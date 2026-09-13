// Imported only by the server route. Browser code must never import this module.
// The unified WebRTC flow keeps the long-lived key on the application server:
// https://developers.openai.com/api/docs/guides/voice-webrtc
const REALTIME_CALLS_URL = "https://api.openai.com/v1/realtime/calls";
const MAX_SDP_BYTES = 64 * 1024;
const SESSION_TIMEOUT_MS = 20_000;

type SessionEnvironment = {
  NODE_ENV?: string;
  OPENAI_API_KEY?: string;
};

type SessionDependencies = {
  environment: SessionEnvironment;
  fetch: typeof fetch;
  timeoutMs?: number;
};

const RESPONSE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

// WebRTC negotiates codecs through SDP; do not force a PCM format here.
const SESSION_CONFIGURATION = {
  type: "realtime",
  model: "gpt-realtime-2.1",
  output_modalities: ["audio"],
  instructions:
    "You are Signal, a calm and attentive conversational assistant. " +
    "Speak in English. Keep replies concise, usually one to three sentences. " +
    "Listen to corrections and continue naturally from the user's latest utterance. " +
    "Do not claim access to tools, live information, or actions you cannot perform.",
  max_output_tokens: 512,
  audio: {
    input: {
      transcription: { model: "gpt-4o-mini-transcribe", language: "en" },
      noise_reduction: { type: "near_field" },
      turn_detection: {
        type: "server_vad",
        // Provider VAD owns turn boundaries and speech interruption. The browser
        // requests a reply after commit, tagging it with the input identity so
        // delayed responses cannot become a newer turn's audible output.
        create_response: false,
        interrupt_response: true,
      },
    },
    output: { voice: "marin" },
  },
};

function json(body: object, status = 200): Response {
  return Response.json(body, { status, headers: RESPONSE_HEADERS });
}

function isLocalDevelopmentRequest(request: Request, environment: SessionEnvironment): boolean {
  if (environment.NODE_ENV !== "development") return false;

  const url = new URL(request.url);
  const host = request.headers.get("host")?.toLowerCase();
  if (
    url.protocol !== "http:" ||
    !host ||
    !/^(localhost|127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?$/.test(host) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password
  ) return false;

  // Next normalizes the internal URL hostname to localhost. Validate both
  // authorities as loopback and keep their ports equal; the actual Host header
  // remains authoritative for the browser's exact same-origin check.
  let requestOrigin: URL;
  try { requestOrigin = new URL(`http://${host}`); }
  catch { return false; }
  if (requestOrigin.port !== url.port) return false;

  const origin = request.headers.get("origin");
  if (origin !== null && origin !== requestOrigin.origin) return false;
  if (request.method === "POST" && origin !== requestOrigin.origin) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return false;

  // Next itself adds these headers even for a direct connection. Permit only
  // that exact loopback form; no external forwarding or proxy chains. Binding
  // next dev to 127.0.0.1 is the network boundary, not these request headers.
  if (request.headers.has("forwarded") || request.headers.has("via")) return false;
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProtocol = request.headers.get("x-forwarded-proto");
  const forwardedPort = request.headers.get("x-forwarded-port");
  const forwardedFor = request.headers.get("x-forwarded-for");
  return (
    (forwardedHost === null || forwardedHost.toLowerCase() === host) &&
    (forwardedProtocol === null || forwardedProtocol === "http") &&
    (forwardedPort === null || forwardedPort === (url.port || "80")) &&
    (forwardedFor === null || ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(forwardedFor))
  );
}

class BodyTooLarge extends Error {}

async function readSdp(body: ReadableStream<Uint8Array> | null, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > MAX_SDP_BYTES) {
        cancel();
        throw new BodyTooLarge();
      }
      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

function isSdp(value: string): boolean {
  return /^v=0\r?\n/.test(value) && /^m=audio /m.test(value) && !value.includes("\0");
}

/** Pure handlers allow tests to inject credentials and fetch without paid calls. */
export function createOpenAISessionHandlers(dependencies: SessionDependencies) {
  const { environment, fetch: providerFetch } = dependencies;
  return {
    GET(request: Request): Response {
      if (!isLocalDevelopmentRequest(request, environment)) {
        return json({ error: "local-development-only" }, 403);
      }
      const available = Boolean(environment.OPENAI_API_KEY?.trim());
      return json(available ? { available: true } : { available: false, reason: "not-configured" });
    },

    async POST(request: Request): Promise<Response> {
      if (!isLocalDevelopmentRequest(request, environment)) {
        return json({ error: "local-development-only" }, 403);
      }
      const apiKey = environment.OPENAI_API_KEY?.trim();
      if (!apiKey) return json({ error: "not-configured" }, 503);
      if (
        request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/sdp" ||
        request.headers.has("content-encoding")
      ) return json({ error: "invalid-content-type" }, 415);
      const contentLength = request.headers.get("content-length");
      if (contentLength !== null && !/^\d+$/.test(contentLength)) {
        return json({ error: "invalid-offer" }, 400);
      }
      if (contentLength !== null && Number(contentLength) > MAX_SDP_BYTES) {
        return json({ error: "offer-too-large" }, 413);
      }

      const controller = new AbortController();
      const abort = () => controller.abort();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, dependencies.timeoutMs ?? SESSION_TIMEOUT_MS);
      request.signal.addEventListener("abort", abort, { once: true });
      if (request.signal.aborted) abort();
      let establishing = false;
      try {
        const offer = await readSdp(request.body, controller.signal);
        if (!isSdp(offer)) return json({ error: "invalid-offer" }, 400);
        const form = new FormData();
        form.set("sdp", offer);
        form.set("session", JSON.stringify(SESSION_CONFIGURATION));
        controller.signal.throwIfAborted();
        establishing = true;
        const response = await providerFetch(REALTIME_CALLS_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok) {
          // Never return or log upstream bodies, which may contain sensitive data.
          void response.body?.cancel().catch(() => undefined);
          return json({ error: response.status === 429 ? "provider-rate-limited" : "provider-rejected" }, response.status === 429 ? 429 : 502);
        }
        const answer = await readSdp(response.body, controller.signal);
        if (!isSdp(answer)) return json({ error: "connection-failed" }, 502);
        return new Response(answer, {
          status: 200,
          headers: { ...RESPONSE_HEADERS, "Content-Type": "application/sdp" },
        });
      } catch (error) {
        if (timedOut) return json({ error: "connection-timeout" }, 504);
        if (request.signal.aborted) return json({ error: "request-aborted" }, 499);
        if (error instanceof BodyTooLarge && !establishing) return json({ error: "offer-too-large" }, 413);
        return json({ error: establishing ? "connection-failed" : "invalid-offer" }, establishing ? 502 : 400);
      } finally {
        clearTimeout(timer);
        request.signal.removeEventListener("abort", abort);
      }
    },
  };
}
