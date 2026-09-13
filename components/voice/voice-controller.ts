import type {
  VoiceErrorCode,
  VoiceEvent,
  VoiceInterruption,
  VoiceMessage,
  VoiceSnapshot,
  VoiceTransport,
  VoiceTransportFactory,
} from "./voice-types";

const MAX_SESSION_EVENTS = 8_192;
const MAX_SESSION_UTTERANCES = 256;
const MAX_MESSAGES = 100;
const MAX_TEXT_LENGTH = 8_000;

interface Utterance {
  id: string;
  order: number;
  started: boolean;
  ended: boolean;
  final: boolean;
  cancelled: boolean;
  responseId: string | null;
}

interface Response {
  id: string;
  utteranceId: string;
  generationDone: boolean;
  playbackDrained: boolean;
  audible: boolean;
  heardText: string;
  audioEndMs: number;
  generatedText: string | null;
}

function initialSnapshot(configured: boolean): VoiceSnapshot {
  return {
    sessionId: 0,
    session: "disconnected",
    turn: "listening",
    microphone: "off",
    mode: configured ? "live" : "unavailable",
    supportsText: false,
    canInterrupt: false,
    error: null,
    transcript: [],
    interimUser: "",
  };
}

function errorCode(error: unknown): VoiceErrorCode {
  if (error && typeof error === "object") {
    if ("code" in error && ["not-configured", "permission-denied", "no-device", "unsupported", "connection", "playback"].includes(String(error.code))) {
      return error.code as VoiceErrorCode;
    }
    if ("name" in error) {
      if (error.name === "NotAllowedError") return "permission-denied";
      if (error.name === "NotFoundError") return "no-device";
      if (error.name === "NotSupportedError") return "unsupported";
    }
  }
  return "connection";
}

/** Session and turn ownership lives here, outside React and the renderer. */
export class VoiceController {
  private snapshot: VoiceSnapshot;
  private readonly listeners = new Set<() => void>();
  private transport: VoiceTransport | null = null;
  private abort: AbortController | null = null;
  private generation = 0;
  private typedCount = 0;
  private readonly eventIds = new Set<string>();
  private readonly utterances = new Map<string, Utterance>();
  private readonly responseIds = new Set<string>();
  private readonly messageOrder = new Map<string, number>();
  private currentUtteranceId: string | null = null;
  private response: Response | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly factory: VoiceTransportFactory | undefined;
  private readonly settleMs: number;

  constructor(factory?: VoiceTransportFactory, options: { settleMs?: number } = {}) {
    this.factory = factory;
    this.settleMs = options.settleMs ?? 900;
    this.snapshot = initialSnapshot(Boolean(factory));
  }

  getSnapshot = (): VoiceSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  start = async (): Promise<void> => {
    if (this.snapshot.session === "connecting" || this.snapshot.session === "connected") return;
    if (!this.factory) {
      this.update({ session: "error", error: "not-configured", microphone: "off" });
      return;
    }

    const generation = ++this.generation;
    this.clearSettle();
    this.eventIds.clear();
    this.utterances.clear();
    this.responseIds.clear();
    this.messageOrder.clear();
    this.currentUtteranceId = null;
    this.response = null;
    this.typedCount = 0;
    const abort = new AbortController();
    this.abort = abort;
    this.update({
      sessionId: generation,
      session: "connecting",
      turn: "listening",
      microphone: "requesting",
      canInterrupt: false,
      transcript: [],
      interimUser: "",
      error: null,
    });
    if (generation !== this.generation || abort.signal.aborted) return;

    try {
      const transport = this.factory();
      this.transport = transport;
      this.update({ mode: transport.mode, supportsText: transport.supportsText });
      if (generation !== this.generation || abort.signal.aborted) return;
      await transport.connect({
        signal: abort.signal,
        onEvent: (event) => {
          if (generation === this.generation && !abort.signal.aborted) this.receive(event);
        },
      });
      // Adapters own late acquisitions too: an aborted connect must release resources
      // before resolving, even if a newer session has already started.
      if (generation !== this.generation || abort.signal.aborted) transport.disconnect();
    } catch (error) {
      if (generation === this.generation && !abort.signal.aborted) this.fail(errorCode(error));
    }
  };

  end = (): void => {
    if (!this.transport && !this.abort && this.snapshot.session === "disconnected") return;
    this.stopResources();
    this.update({ session: "disconnected", turn: "listening", microphone: "off", canInterrupt: false, interimUser: "", error: null });
  };

  interrupt = (): void => {
    this.interruptResponse("manual");
  };

  private interruptResponse(reason: VoiceInterruption["reason"]): void {
    if (this.snapshot.session !== "connected" || !this.snapshot.canInterrupt || !this.transport) return;
    const utterance = this.currentUtteranceId ? this.utterances.get(this.currentUtteranceId) : undefined;
    if (!utterance || utterance.cancelled) return;

    const response = this.response;
    const interruption: VoiceInterruption = {
      utteranceId: utterance.id,
      responseId: response?.id ?? null,
      reason,
      ...(this.transport.historyReconciliation === "provider" ? {} : {
        heardText: response?.heardText ?? "",
        audioEndMs: response?.audioEndMs ?? 0,
      }),
    };
    utterance.cancelled = true;
    this.response = null;
    this.clearSettle();
    if (response) this.recordResponse(response, true);
    // Invalidate first: synchronous adapter callbacks cannot restore cancelled output.
    this.update({ turn: "interrupted", canInterrupt: false });
    const generation = this.generation;
    try {
      // Contract: this call clears audible output synchronously, before its promise.
      const cancellation = this.transport.interrupt(interruption);
      void cancellation.catch(() => {
        if (generation === this.generation) this.fail("connection");
      });
      this.scheduleListening();
    } catch {
      this.fail("connection");
    }
  }

  submitText = (value: string): boolean => {
    const text = value.trim().slice(0, MAX_TEXT_LENGTH);
    if (!text || this.snapshot.session !== "connected" || !this.snapshot.supportsText || !this.transport) return false;
    const utteranceId = `typed:${this.snapshot.sessionId}:${++this.typedCount}`;
    const utterance = this.beginUtterance(utteranceId, "text");
    if (!utterance || !this.transport || this.snapshot.session !== "connected") return false;
    utterance.ended = true;
    utterance.final = true;
    this.addMessage({ id: `user:${utteranceId}`, role: "user", text }, utteranceId);
    this.update({ interimUser: "", turn: "awaiting-reply", canInterrupt: true });
    const generation = this.generation;
    try {
      void this.transport.submitText(text, utteranceId).catch((error: unknown) => {
        if (generation === this.generation && this.currentUtteranceId === utteranceId && !utterance.cancelled) this.fail(errorCode(error));
      });
      return true;
    } catch (error) {
      this.fail(errorCode(error));
      return false;
    }
  };

  dispose = (): void => {
    this.end();
    this.listeners.clear();
  };

  private receive(event: VoiceEvent): void {
    if (this.eventIds.has(event.eventId)) return;
    // Keep tombstones for the whole session. Never evict IDs and accept stale work.
    if (this.eventIds.size >= MAX_SESSION_EVENTS) { this.fail("connection"); return; }
    this.eventIds.add(event.eventId);
    if (event.type === "error") { this.fail(event.code); return; }
    if (event.type === "connected") {
      if (this.snapshot.session === "connecting") this.update({ session: "connected" });
      return;
    }
    if (event.type === "microphone") { this.update({ microphone: event.state }); return; }
    if (this.snapshot.session !== "connected") return;

    if (event.type === "speech-start") {
      const known = this.utterances.get(event.utteranceId);
      if (known?.started || known?.ended || known?.cancelled || (known && known.id !== this.currentUtteranceId)) return;
      const utterance = known ?? this.beginUtterance(event.utteranceId, "speech");
      if (!utterance || this.snapshot.session !== "connected") return;
      utterance.started = true;
      this.clearSettle();
      this.update({ turn: "user-speaking", interimUser: "" });
      return;
    }
    if (event.type === "speech-end") {
      const utterance = this.utterances.get(event.utteranceId);
      if (!utterance || utterance.ended) return;
      utterance.ended = true;
      if (utterance.id === this.currentUtteranceId && !utterance.cancelled && !this.response) {
        this.update({ turn: "awaiting-reply", canInterrupt: true });
      }
      return;
    }
    if (event.type === "user-transcript") {
      // The adapter announces input with speech-start and commits it with speech-end.
      // A transcript alone must never seize control from the current utterance.
      const utterance = this.utterances.get(event.utteranceId);
      if (!utterance || utterance.final || this.snapshot.session !== "connected") return;
      const text = event.text.slice(0, MAX_TEXT_LENGTH);
      if (event.final) {
        utterance.final = true;
        if (text.trim()) this.addMessage({ id: `user:${utterance.id}`, role: "user", text }, utterance.id);
        if (utterance.id === this.currentUtteranceId) this.update({ interimUser: "" });
      } else if (utterance.id === this.currentUtteranceId && !utterance.cancelled) {
        this.update({ interimUser: text });
      }
      return;
    }
    if (event.type === "response-start") {
      if (this.responseIds.has(event.responseId)) return;
      const utterance = this.utterances.get(event.utteranceId);
      if (!utterance || utterance.id !== this.currentUtteranceId || !utterance.ended || utterance.cancelled || utterance.responseId || this.response) return;
      this.responseIds.add(event.responseId);
      utterance.responseId = event.responseId;
      this.clearSettle();
      this.response = { id: event.responseId, utteranceId: utterance.id, generationDone: false, playbackDrained: false, audible: false, heardText: "", audioEndMs: 0, generatedText: this.transport?.historyReconciliation === "provider" ? "" : null };
      this.update({ turn: "awaiting-reply", canInterrupt: true });
      return;
    }

    const response = this.response;
    if (!response || response.id !== event.responseId) return;
    switch (event.type) {
      case "response-text":
        // Provider transcripts can run ahead of audio. Display them as generated,
        // without claiming that their words have already been heard.
        if (response.generatedText !== null) {
          response.generatedText = event.text.slice(0, MAX_TEXT_LENGTH);
          this.recordResponse(response);
        }
        break;
      case "response-complete":
        response.generationDone = true;
        this.finishIfDrained(response);
        break;
      case "playback-start":
        if (response.playbackDrained) return;
        response.audible = true;
        this.update({ turn: "assistant-speaking", canInterrupt: true });
        break;
      case "playback-progress":
        if (response.generatedText !== null) return;
        if (response.playbackDrained || !Number.isFinite(event.audioEndMs) || event.audioEndMs < response.audioEndMs) return;
        response.heardText = event.heardText.slice(0, MAX_TEXT_LENGTH);
        response.audioEndMs = Math.max(0, event.audioEndMs);
        this.recordResponse(response);
        break;
      case "playback-end":
        if (response.playbackDrained) return;
        if (response.generatedText === null) {
          if (typeof event.heardText !== "string" || typeof event.audioEndMs !== "number" || !Number.isFinite(event.audioEndMs) || event.audioEndMs < response.audioEndMs) return;
          response.audioEndMs = event.audioEndMs;
          response.heardText = event.heardText.slice(0, MAX_TEXT_LENGTH);
        }
        response.playbackDrained = true;
        response.audible = false;
        this.recordResponse(response);
        if (!response.generationDone) this.update({ turn: "awaiting-reply" });
        this.finishIfDrained(response);
        break;
    }
  }

  private beginUtterance(id: string, reason: "speech" | "text"): Utterance | undefined {
    if (this.utterances.size >= MAX_SESSION_UTTERANCES) { this.fail("connection"); return; }
    if (this.snapshot.canInterrupt) this.interruptResponse(reason);
    if (this.snapshot.session !== "connected") return;
    this.clearSettle();
    const utterance: Utterance = { id, order: this.utterances.size, started: false, ended: false, final: false, cancelled: false, responseId: null };
    this.utterances.set(id, utterance);
    this.currentUtteranceId = id;
    return utterance;
  }

  private finishIfDrained(response: Response): void {
    if (!response.generationDone || !response.playbackDrained) return;
    this.response = null;
    this.update({ turn: "settling", canInterrupt: false });
    this.scheduleListening();
  }

  private scheduleListening(): void {
    this.clearSettle();
    const generation = this.generation;
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      if (generation === this.generation && this.snapshot.session === "connected") this.update({ turn: "listening" });
    }, this.settleMs);
  }

  private clearSettle(): void {
    if (this.settleTimer !== null) clearTimeout(this.settleTimer);
    this.settleTimer = null;
  }

  private recordResponse(response: Response, interrupted = false): void {
    const text = response.generatedText ?? response.heardText;
    if (!text.trim()) return;
    this.addMessage({ id: `assistant:${response.id}`, role: "assistant", text, ...(response.generatedText !== null ? { alignment: "generated" as const } : {}), ...(interrupted ? { interrupted: true } : {}) }, response.utteranceId);
  }

  private addMessage(message: VoiceMessage, utteranceId: string): void {
    const utterance = this.utterances.get(utteranceId);
    if (!utterance) return;
    this.messageOrder.set(message.id, utterance.order * 2 + (message.role === "assistant" ? 1 : 0));
    const transcript = [...this.snapshot.transcript];
    const index = transcript.findIndex((item) => item.id === message.id);
    if (index >= 0) transcript[index] = message;
    else transcript.push(message);
    // Final transcription can arrive after audible output. Preserve conversational
    // order instead of ordering messages by network callback arrival time.
    transcript.sort((left, right) => this.messageOrder.get(left.id)! - this.messageOrder.get(right.id)!);
    this.update({ transcript: transcript.slice(-MAX_MESSAGES) });
  }

  private stopResources(): void {
    ++this.generation;
    this.clearSettle();
    const transport = this.transport;
    const abort = this.abort;
    this.transport = null;
    this.abort = null;
    if (this.response) this.recordResponse(this.response, true);
    this.response = null;
    // Invalidate before abort/disconnect, since either may synchronously emit.
    abort?.abort();
    this.update({ session: "stopping", microphone: "off", canInterrupt: false });
    try { transport?.disconnect(); } catch { /* Local teardown must still finish. */ }
  }

  private fail(code: VoiceErrorCode): void {
    this.stopResources();
    this.update({ session: "error", turn: "listening", microphone: "off", canInterrupt: false, interimUser: "", error: code });
  }

  private update(patch: Partial<VoiceSnapshot>): void {
    if (Object.entries(patch).every(([key, value]) => this.snapshot[key as keyof VoiceSnapshot] === value)) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
}
