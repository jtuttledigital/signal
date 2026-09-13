import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAISessionHandlers } from "./openai-session.ts";

const ORIGIN = "http://127.0.0.1:3000";
const OFFER = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const ANSWER = "v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const PLACEHOLDER = "test-only-placeholder";

function request({ method = "POST", url = `${ORIGIN}/api/voice/session`, headers = {}, body = OFFER, signal } = {}) {
  const result = new Request(url, {
    method,
    headers: {
      host: new URL(url).host,
      ...(method === "POST" ? { origin: new URL(url).origin, "content-type": "application/sdp" } : {}),
      ...headers,
    },
    ...(method === "POST" ? { body, duplex: "half" } : {}),
    signal,
  });
  return result;
}

function handlers({ environment = { NODE_ENV: "development", OPENAI_API_KEY: PLACEHOLDER }, fetch, timeoutMs } = {}) {
  return createOpenAISessionHandlers({
    environment,
    fetch: fetch ?? (async () => { assert.fail("No external request should be attempted"); }),
    timeoutMs,
  });
}

async function assertError(response, status, error) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
}

test("availability exposes only configuration presence without contacting OpenAI", async () => {
  const present = handlers().GET(request({ method: "GET" }));
  assert.deepEqual(await present.json(), { available: true });
  const missing = handlers({ environment: { NODE_ENV: "development" } }).GET(request({ method: "GET" }));
  assert.deepEqual(await missing.json(), { available: false, reason: "not-configured" });
  const blank = handlers({ environment: { NODE_ENV: "development", OPENAI_API_KEY: "  " } }).GET(request({ method: "GET" }));
  assert.deepEqual(await blank.json(), { available: false, reason: "not-configured" });
  assert.match(present.headers.get("cache-control"), /no-store/);
});

test("production, test, and unspecified runtimes always close both methods", async () => {
  for (const NODE_ENV of ["production", "test", undefined]) {
    const endpoint = handlers({ environment: { NODE_ENV, OPENAI_API_KEY: PLACEHOLDER } });
    await assertError(endpoint.GET(request({ method: "GET" })), 403, "local-development-only");
    await assertError(await endpoint.POST(request()), 403, "local-development-only");
  }
});

test("only exact loopback request hosts are accepted", async () => {
  for (const url of [
    "http://signal.example:3000/api/voice/session",
    "http://localhost.evil.example:3000/api/voice/session",
    "http://192.168.1.2:3000/api/voice/session",
    "http://0.0.0.0:3000/api/voice/session",
    "https://127.0.0.1:3000/api/voice/session",
  ]) {
    await assertError(await handlers().POST(request({ url })), 403, "local-development-only");
  }
  for (const host of ["evil.example", "localhost:3000", "127.0.0.1:3001", "127.0.0.1:65536", "127.0.0.1:3000, evil.example", "127.1:3000", "2130706433:3000"]) {
    await assertError(await handlers().POST(request({ headers: { host } })), 403, "local-development-only");
  }
  const missingHost = request();
  missingHost.headers.delete("host");
  await assertError(await handlers().POST(missingHost), 403, "local-development-only");
});

test("localhost and IPv6 loopback availability are supported", async () => {
  for (const url of ["http://localhost:3000/api/voice/session", "http://[::1]:3000/api/voice/session"]) {
    assert.deepEqual(await handlers().GET(request({ method: "GET", url })).json(), { available: true });
  }
});

test("POST requires an exact same origin and rejects cross-site browser requests", async () => {
  for (const origin of ["null", "https://127.0.0.1:3000", "http://localhost:3000", "http://127.0.0.1:3001", `${ORIGIN}/`, "https://evil.example"]) {
    await assertError(await handlers().POST(request({ headers: { origin } })), 403, "local-development-only");
  }
  const missingOrigin = request();
  missingOrigin.headers.delete("origin");
  await assertError(await handlers().POST(missingOrigin), 403, "local-development-only");
  for (const site of ["same-site", "cross-site"]) {
    const headers = { "sec-fetch-site": site };
    await assertError(await handlers().POST(request({ headers })), 403, "local-development-only");
    await assertError(handlers().GET(request({ method: "GET", headers })), 403, "local-development-only");
  }
});

test("external forwarding, proxy chains, and rewritten origins are rejected", async () => {
  for (const headers of [
    { forwarded: "for=127.0.0.1" },
    { via: "proxy" },
    { "x-forwarded-host": "public.example" },
    { "x-forwarded-host": "127.0.0.1:3000, public.example" },
    { "x-forwarded-proto": "https" },
    { "x-forwarded-port": "443" },
    { "x-forwarded-for": "203.0.113.12" },
    { "x-forwarded-for": "127.0.0.1, 203.0.113.12" },
  ]) {
    await assertError(await handlers().POST(request({ headers })), 403, "local-development-only");
  }
});

test("Next's direct loopback forwarding headers remain usable", async () => {
  const response = handlers().GET(request({ method: "GET", headers: {
    "x-forwarded-host": "127.0.0.1:3000",
    "x-forwarded-proto": "http",
    "x-forwarded-port": "3000",
    "x-forwarded-for": "::ffff:127.0.0.1",
    "sec-fetch-site": "same-origin",
  } }));
  assert.deepEqual(await response.json(), { available: true });
});

test("missing credentials fail before reading the body or contacting the provider", async () => {
  const endpoint = handlers({ environment: { NODE_ENV: "development" } });
  const response = await endpoint.POST(request({ body: "invalid" }));
  await assertError(response, 503, "not-configured");
});

test("Next's normalized localhost URL preserves exact browser Host and Origin checks", async () => {
  const endpoint = handlers({ environment: { NODE_ENV: "development" } });
  const url = "http://localhost:3000/api/voice/session";
  const headers = {
    host: "127.0.0.1:3000", origin: ORIGIN,
    "x-forwarded-host": "127.0.0.1:3000", "x-forwarded-for": "127.0.0.1",
    "x-forwarded-port": "3000", "x-forwarded-proto": "http",
  };
  assert.deepEqual(await endpoint.GET(request({ method: "GET", url, headers })).json(), { available: false, reason: "not-configured" });
  await assertError(await endpoint.POST(request({ url, headers })), 503, "not-configured");
  await assertError(await endpoint.POST(request({ url, headers: { ...headers, origin: "http://localhost:3000" } })), 403, "local-development-only");
  await assertError(await endpoint.POST(request({ url: "http://localhost:3001/api/voice/session", headers })), 403, "local-development-only");
  await assertError(await endpoint.POST(request({ url: "http://public.example:3000/api/voice/session", headers })), 403, "local-development-only");
});

test("only uncompressed application/sdp offers are accepted", async () => {
  for (const headers of [
    { "content-type": "application/json" },
    { "content-type": "text/plain" },
    { "content-type": "multipart/form-data" },
    { "content-encoding": "gzip" },
  ]) {
    await assertError(await handlers().POST(request({ headers })), 415, "invalid-content-type");
  }
});

test("invalid, empty, binary, and oversized SDP offers cannot reach the provider", async () => {
  for (const body of ["", "text", "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 111\r\n", `${OFFER}\0`, new Uint8Array([0xff])]) {
    await assertError(await handlers().POST(request({ body })), 400, "invalid-offer");
  }
  await assertError(await handlers().POST(request({ headers: { "content-length": "65537" } })), 413, "offer-too-large");
  await assertError(await handlers().POST(request({ headers: { "content-length": "invalid" } })), 400, "invalid-offer");
  await assertError(await handlers().POST(request({ body: `${OFFER}${"a".repeat(65536)}`, headers: { "content-length": "1" } })), 413, "offer-too-large");
});

test("streaming input is bounded without relying on Content-Length", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(32769)); },
    cancel() { cancelled = true; },
  });
  await assertError(await handlers().POST(request({ body: stream })), 413, "offer-too-large");
  assert.equal(cancelled, true);
});

test("successful unified handshake sends a server-owned config and returns only SDP", async () => {
  let calls = 0;
  const response = await handlers({ fetch: async (url, options) => {
    calls += 1;
    assert.equal(url, "https://api.openai.com/v1/realtime/calls");
    assert.equal(options.method, "POST");
    assert.deepEqual(options.headers, { Authorization: `Bearer ${PLACEHOLDER}` });
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.signal.aborted, false);
    assert.ok(options.body instanceof FormData);
    assert.equal(options.body.get("sdp"), OFFER);
    const config = JSON.parse(options.body.get("session"));
    assert.equal(config.type, "realtime");
    assert.equal(config.model, "gpt-realtime-2.1");
    assert.deepEqual(config.output_modalities, ["audio"]);
    assert.equal(config.max_output_tokens, 512);
    assert.match(config.instructions, /one to three sentences/);
    assert.deepEqual(config.audio, {
      input: {
        transcription: { model: "gpt-4o-mini-transcribe", language: "en" },
        noise_reduction: { type: "near_field" },
        turn_detection: { type: "server_vad", create_response: false, interrupt_response: true },
      },
      output: { voice: "marin" },
    });
    return new Response(ANSWER, { status: 201, headers: { "content-type": "application/sdp", location: "https://api.openai.com/v1/realtime/calls/private-id" } });
  } }).POST(request({ headers: { "content-type": "application/sdp; charset=utf-8" } }));
  assert.equal(calls, 1);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/sdp");
  assert.equal(response.headers.get("location"), null);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(await response.text(), ANSWER);
});

test("provider rejection and rate limit bodies never reach the browser", async () => {
  for (const status of [400, 401, 403, 429, 500]) {
    const response = await handlers({ fetch: async () => new Response(`sensitive provider detail ${PLACEHOLDER}`, { status }) }).POST(request());
    await assertError(response, status === 429 ? 429 : 502, status === 429 ? "provider-rate-limited" : "provider-rejected");
  }
});

test("provider network errors and malformed answers are sanitized", async () => {
  await assertError(await handlers({ fetch: async () => { throw new Error(`sensitive ${PLACEHOLDER}`); } }).POST(request()), 502, "connection-failed");
  for (const body of ["private provider data", `${ANSWER}${"x".repeat(65536)}`]) {
    await assertError(await handlers({ fetch: async () => new Response(body) }).POST(request()), 502, "connection-failed");
  }
});

test("aborted incoming requests never establish a session", async () => {
  const controller = new AbortController();
  controller.abort();
  await assertError(await handlers().POST(request({ signal: controller.signal })), 499, "request-aborted");
});

test("request cancellation aborts in-flight provider establishment", async () => {
  const controller = new AbortController();
  let upstreamSignal;
  const response = await handlers({ fetch: async (_url, options) => {
    upstreamSignal = options.signal;
    controller.abort();
    upstreamSignal.throwIfAborted();
  } }).POST(request({ signal: controller.signal }));
  assert.equal(upstreamSignal.aborted, true);
  await assertError(response, 499, "request-aborted");
});

test("provider establishment timeout aborts fetch and returns a bounded error", async () => {
  let upstreamSignal;
  const response = await handlers({ timeoutMs: 5, fetch: (_url, options) => new Promise((_resolve, reject) => {
    upstreamSignal = options.signal;
    upstreamSignal.addEventListener("abort", () => reject(upstreamSignal.reason), { once: true });
  }) }).POST(request());
  assert.equal(upstreamSignal.aborted, true);
  await assertError(response, 504, "connection-timeout");
});

test("timeout cancels stalled request body before provider contact", async () => {
  let cancelled = false;
  const body = new ReadableStream({ cancel() { cancelled = true; } });
  await assertError(await handlers({ timeoutMs: 5 }).POST(request({ body })), 504, "connection-timeout");
  assert.equal(cancelled, true);
});

test("timeout also bounds reading the upstream answer and cancels its stream", async () => {
  let cancelled = false;
  const body = new ReadableStream({ cancel() { cancelled = true; } });
  await assertError(await handlers({ timeoutMs: 5, fetch: async () => new Response(body) }).POST(request()), 504, "connection-timeout");
  assert.equal(cancelled, true);
});
