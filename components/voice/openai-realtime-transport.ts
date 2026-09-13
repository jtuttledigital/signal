import type { VoiceErrorCode, VoiceEvent, VoiceInterruption, VoiceTransport } from "./voice-types";

// Official Realtime API contract (not GPT-Live): see docs/SIGNAL_VOICE_IMPLEMENTATION.md.
const SESSION_URL = "/api/voice/session";
const START_TIMEOUT_MS = 30_000;
const CANCEL_TIMEOUT_MS = 10_000;
const MAX_TEXT = 8_000;

export interface RealtimePlatform {
  supported(): boolean;
  fetch: typeof fetch;
  createPeer(): RTCPeerConnection;
  createAudio(): HTMLAudioElement;
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
}

const browserPlatform: RealtimePlatform = {
  supported: () => typeof window !== "undefined" && window.isSecureContext &&
    typeof RTCPeerConnection !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia),
  fetch: (...args) => fetch(...args),
  createPeer: () => new RTCPeerConnection(),
  createAudio: () => document.createElement("audio"),
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
};

interface Deferred {
  promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  // A connection can fail before connect reaches its final await.
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

interface Turn {
  id: string;
  inputId: string;
  committed: boolean;
  requested: boolean;
  cancelled: boolean;
  reason?: VoiceInterruption["reason"];
  responseId?: string;
  generationDone: boolean;
  hasAudio: boolean;
  playing: boolean;
  playbackAnnounced: boolean;
  drained: boolean;
  cleared: boolean;
  reconciled: boolean;
  cancelSent: boolean;
  clearSent: boolean;
  explicitCancel: boolean;
  transcript: string;
  cancellation?: Deferred;
  timer?: ReturnType<typeof setTimeout>;
}

type ProviderEvent = Record<string, unknown>;
type EventPayload = VoiceEvent extends infer E ? E extends VoiceEvent ? Omit<E, "eventId"> : never : never;
function object(value: unknown): ProviderEvent {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as ProviderEvent : {};
}
function string(value: unknown): string { return typeof value === "string" ? value : ""; }

/** One WebRTC session. Media stays here; only normalized events reach the controller. */
export class OpenAIRealtimeTransport implements VoiceTransport {
  readonly mode = "live" as const;
  readonly supportsText = true;
  readonly historyReconciliation = "provider" as const;
  private readonly platform: RealtimePlatform;
  private readonly lifetime = new AbortController();
  private peer: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private audio: HTMLAudioElement | null = null;
  private input: MediaStream | null = null;
  private output: MediaStream | null = null;
  private parentSignal: AbortSignal | null = null;
  private onEvent: ((event: VoiceEvent) => void) | null = null;
  private readonly ready = deferred();
  private started = false;
  private closed = false;
  private connected = false;
  private sessionCreated = false;
  private audioReady = false;
  private counter = 0;
  private latestTurn: string | null = null;
  private readonly turns = new Map<string, Turn>();
  private readonly inputTurns = new Map<string, string>();
  private readonly responses = new Map<string, Turn>();
  private readonly seen = new Set<string>();
  private readonly cancelCommands = new Map<string, Turn>();
  private startupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(platform: RealtimePlatform = browserPlatform) { this.platform = platform; }

  async connect({ signal, onEvent }: { signal: AbortSignal; onEvent: (event: VoiceEvent) => void }): Promise<void> {
    if (this.closed) return;
    if (this.started) throw { code: "connection" };
    this.started = true;
    this.onEvent = onEvent;
    this.parentSignal = signal;
    signal.addEventListener("abort", this.disconnect, { once: true });
    if (signal.aborted) { this.disconnect(); return; }
    this.startupTimer = setTimeout(() => this.fail("connection"), START_TIMEOUT_MS);
    const scope = this.lifetime.signal;
    try {
      if (!this.platform.supported()) throw { code: "unsupported" };
      this.emit({ type: "microphone", state: "off" });
      if (this.closed) return;
      // Read-only availability check precedes capture; it never creates a paid session.
      const availability = await this.platform.fetch(SESSION_URL, { cache: "no-store", signal: scope });
      const config = object(await availability.json());
      if (!availability.ok || config.available !== true) throw { code: config.reason === "not-configured" ? "not-configured" : "unsupported" };
      if (this.closed) return;
      this.emit({ type: "microphone", state: "requesting" });
      if (this.closed) return;
      const input = await this.platform.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      // getUserMedia itself cannot be aborted. Always release a late permission grant.
      if (this.closed) { input.getTracks().forEach((track) => track.stop()); return; }
      this.input = input;
      this.emit({ type: "microphone", state: "on" });
      if (this.closed) return;
      for (const track of input.getTracks()) track.addEventListener("ended", this.onInputEnded);

      const audio = this.platform.createAudio();
      this.audio = audio;
      audio.autoplay = true;
      audio.muted = true;
      audio.setAttribute("playsinline", "");
      audio.addEventListener("playing", this.onAudioPlaying);
      audio.addEventListener("error", this.onAudioError);

      const peer = this.platform.createPeer();
      this.peer = peer;
      peer.addEventListener("track", this.onTrack);
      peer.addEventListener("connectionstatechange", this.onPeerState);
      input.getAudioTracks().forEach((track) => peer.addTrack(track, input));
      const channel = peer.createDataChannel("oai-events");
      this.channel = channel;
      channel.addEventListener("open", this.checkConnected);
      channel.addEventListener("message", this.onMessage);
      channel.addEventListener("close", this.onChannelClosed);
      channel.addEventListener("error", this.onChannelClosed);
      const offer = await peer.createOffer();
      if (this.closed) return;
      await peer.setLocalDescription(offer);
      if (this.closed) return;
      const answer = await this.platform.fetch(SESSION_URL, {
        method: "POST", headers: { "Content-Type": "application/sdp" },
        body: offer.sdp, signal: scope, cache: "no-store",
      });
      if (!answer.ok) {
        const failure = object(await answer.json().catch(() => ({})));
        throw { code: failure.error === "not-configured" ? "not-configured" : "connection" };
      }
      const sdp = await answer.text();
      if (this.closed) return;
      await peer.setRemoteDescription({ type: "answer", sdp });
      this.checkConnected();
      await this.ready.promise;
    } catch (error) {
      this.disconnect();
      if (!signal.aborted) throw error;
    }
  }

  async submitText(text: string, utteranceId: string): Promise<void> {
    if (!this.connected || this.closed) throw { code: "connection" };
    const turn = this.newTurn(utteranceId, `signal_user_${++this.counter}`);
    turn.committed = true;
    await this.waitForCancellations();
    if (!this.isCurrent(turn)) return;
    this.send({ type: "conversation.item.create", item: {
      id: turn.inputId, type: "message", role: "user", content: [{ type: "input_text", text }],
    } });
    await this.requestResponse(turn);
  }

  interrupt(interruption: VoiceInterruption): Promise<void> {
    // Mute immediately, including queued RTP audio; capture stays enabled.
    if (this.audio) this.audio.muted = true;
    const turn = this.turns.get(interruption.utteranceId);
    if (!turn) return Promise.resolve();
    if (turn.cancellation) return turn.cancellation.promise;
    turn.cancelled = true;
    turn.reason = interruption.reason;
    turn.explicitCancel = interruption.reason !== "speech";
    if (!turn.requested) return Promise.resolve();
    const cancellation = deferred();
    turn.cancellation = cancellation;
    turn.timer = setTimeout(() => {
      cancellation.reject({ code: "connection" });
      this.fail("connection");
    }, CANCEL_TIMEOUT_MS);
    if (turn.responseId) this.cancelRemote(turn);
    // If response.created is still in flight, its metadata finds this tombstone.
    // Cancel that response explicitly on arrival: it started after the VAD event.
    return cancellation.promise;
  }

  disconnect = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    this.onEvent = null;
    this.lifetime.abort();
    this.parentSignal?.removeEventListener("abort", this.disconnect);
    if (this.startupTimer !== null) clearTimeout(this.startupTimer);
    this.ready.resolve();
    for (const turn of this.turns.values()) {
      if (turn.timer) clearTimeout(turn.timer);
      turn.cancellation?.resolve();
    }
    this.input?.getTracks().forEach((track) => { track.removeEventListener("ended", this.onInputEnded); track.stop(); });
    this.output?.getTracks().forEach((track) => track.stop());
    if (this.channel) {
      this.channel.removeEventListener("open", this.checkConnected);
      this.channel.removeEventListener("message", this.onMessage);
      this.channel.removeEventListener("close", this.onChannelClosed);
      this.channel.removeEventListener("error", this.onChannelClosed);
      this.channel.close();
    }
    if (this.peer) {
      this.peer.removeEventListener("track", this.onTrack);
      this.peer.removeEventListener("connectionstatechange", this.onPeerState);
      this.peer.close();
    }
    if (this.audio) {
      this.audio.muted = true;
      this.audio.pause();
      this.audio.srcObject = null;
      this.audio.removeEventListener("playing", this.onAudioPlaying);
      this.audio.removeEventListener("error", this.onAudioError);
      this.audio.remove();
    }
    this.audio = null;
    this.peer = null;
    this.channel = null;
    this.input = null;
    this.output = null;
  };

  private emit(event: EventPayload): void { if (!this.closed) this.onEvent?.({ ...event, eventId: `openai:${++this.counter}` } as VoiceEvent); }
  private fail(code: VoiceErrorCode): void { this.ready.reject({ code }); this.emit({ type: "error", code }); this.disconnect(); }
  private send(event: ProviderEvent): string {
    if (this.closed || this.channel?.readyState !== "open") throw { code: "connection" };
    const eventId = `signal_event_${++this.counter}`;
    this.channel.send(JSON.stringify({ ...event, event_id: eventId }));
    return eventId;
  }
  private isCurrent(turn: Turn): boolean { return !this.closed && !turn.cancelled && this.latestTurn === turn.id; }
  private newTurn(id: string, inputId: string): Turn {
    const turn: Turn = { id, inputId, committed: false, requested: false, cancelled: false, generationDone: false, hasAudio: false, playing: false, playbackAnnounced: false, drained: false, cleared: false, reconciled: false, cancelSent: false, clearSent: false, explicitCancel: false, transcript: "" };
    this.turns.set(id, turn);
    this.inputTurns.set(inputId, id);
    this.latestTurn = id;
    return turn;
  }
  private async waitForCancellations(): Promise<void> {
    await Promise.all([...this.turns.values()].flatMap((turn) => turn.cancellation ? [turn.cancellation.promise] : []));
  }
  private async requestResponse(turn: Turn): Promise<void> {
    await this.waitForCancellations();
    if (!this.isCurrent(turn) || turn.requested) return;
    turn.requested = true;
    this.send({ type: "response.create", response: { metadata: { signal_utterance_id: turn.id } } });
  }
  private cancelRemote(turn: Turn): void {
    // Late metadata from a settled cancellation has no authority to clear the
    // session-wide output buffer, which may already belong to the next turn.
    if (!turn.responseId || turn.reconciled) return;
    if (turn.explicitCancel && !turn.generationDone && !turn.cancelSent) {
      turn.cancelSent = true;
      this.cancelCommands.set(this.send({ type: "response.cancel", response_id: turn.responseId }), turn);
    }
    if (turn.explicitCancel && turn.hasAudio && !turn.drained && !turn.cleared && !turn.clearSent) {
      turn.clearSent = true;
      this.send({ type: "output_audio_buffer.clear" });
    }
    this.finishCancellation(turn);
  }
  private finishCancellation(turn: Turn): void {
    if (turn.generationDone && (!turn.hasAudio || turn.drained || turn.cleared)) {
      turn.reconciled = true;
      if (turn.timer) clearTimeout(turn.timer);
      turn.cancellation?.resolve();
    }
  }
  private announcePlayback(turn: Turn): void {
    if (!this.audio || !this.audioReady || !turn.playing || !this.isCurrent(turn) || turn.playbackAnnounced) return;
    this.audio.muted = false;
    turn.playbackAnnounced = true;
    // Server playback event + running media element, not an acoustic measurement.
    this.emit({ type: "playback-start", responseId: turn.responseId! });
  }
  private checkConnected = (): void => {
    if (this.closed || this.connected || !this.sessionCreated || this.channel?.readyState !== "open" || this.peer?.connectionState !== "connected") return;
    this.connected = true;
    if (this.startupTimer !== null) clearTimeout(this.startupTimer);
    this.emit({ type: "connected" });
    this.ready.resolve();
  };
  private onPeerState = (): void => {
    if (this.peer?.connectionState === "failed" || this.peer?.connectionState === "disconnected" || this.peer?.connectionState === "closed") this.fail("connection");
    else this.checkConnected();
  };
  private onChannelClosed = (): void => this.fail("connection");
  private onInputEnded = (): void => this.fail("no-device");
  private onAudioError = (): void => this.fail("playback");
  private onAudioPlaying = (): void => {
    this.audioReady = true;
    if (this.latestTurn) { const turn = this.turns.get(this.latestTurn); if (turn) this.announcePlayback(turn); }
  };
  private onTrack = (event: RTCTrackEvent): void => {
    if (this.closed || !this.audio) { event.track.stop(); return; }
    this.output = event.streams[0] ?? new MediaStream([event.track]);
    this.audio.srcObject = this.output;
    void this.audio.play().catch(() => { if (!this.closed) this.fail("playback"); });
  };
  private onMessage = (message: MessageEvent): void => {
    if (this.closed) return;
    try {
      if (typeof message.data !== "string" || message.data.length > 1_000_000) throw new Error("Invalid event");
      this.receive(object(JSON.parse(message.data)));
    } catch { this.fail("connection"); }
  };

  private receive(event: ProviderEvent): void {
    const eventId = string(event.event_id);
    if (eventId && this.seen.has(eventId)) return;
    if (this.seen.size >= 16_384 || this.turns.size > 256) { this.fail("connection"); return; }
    if (eventId) this.seen.add(eventId);
    const type = string(event.type);
    if (type === "session.created") { this.sessionCreated = true; this.checkConnected(); return; }
    if (type === "error") {
      const error = object(event.error);
      const cancelled = this.cancelCommands.get(string(error.event_id));
      // Only the documented no-active-response cancellation race is harmless.
      if (cancelled && string(error.code) === "response_cancel_not_active") {
        cancelled.generationDone = true;
        this.finishCancellation(cancelled);
        return;
      }
      this.fail("connection"); return;
    }
    if (!this.connected) return;
    const itemId = string(event.item_id);
    if (type === "input_audio_buffer.speech_started" && itemId) {
      if (this.inputTurns.has(itemId)) return;
      if (this.audio) this.audio.muted = true;
      this.newTurn(itemId, itemId);
      this.emit({ type: "speech-start", utteranceId: itemId });
      return;
    }
    const inputTurn = this.turns.get(this.inputTurns.get(itemId) ?? "");
    if (type === "input_audio_buffer.speech_stopped" && inputTurn) {
      this.emit({ type: "speech-end", utteranceId: inputTurn.id }); return;
    }
    if (type === "input_audio_buffer.committed" && inputTurn && !inputTurn.committed) {
      inputTurn.committed = true;
      this.emit({ type: "speech-end", utteranceId: inputTurn.id });
      void this.requestResponse(inputTurn).catch(() => this.fail("connection"));
      return;
    }
    if (type === "conversation.item.input_audio_transcription.completed" && inputTurn) {
      this.emit({ type: "user-transcript", utteranceId: inputTurn.id, text: string(event.transcript), final: true }); return;
    }
    if (type === "conversation.item.input_audio_transcription.failed") {
      // Keep conversation usable; never fabricate an ASR result.
      return;
    }
    const response = object(event.response);
    const responseId = string(event.response_id) || string(response.id);
    if (type === "response.created") {
      if (this.responses.has(responseId)) return;
      const turn = this.turns.get(string(object(response.metadata).signal_utterance_id));
      if (!turn || !turn.requested || turn.responseId || !responseId) { this.fail("connection"); return; }
      turn.responseId = responseId;
      this.responses.set(responseId, turn);
      if (turn.cancelled) { turn.explicitCancel = true; this.cancelRemote(turn); }
      else this.emit({ type: "response-start", responseId, utteranceId: turn.id });
      return;
    }
    const turn = this.responses.get(responseId);
    if (!turn) return;
    if (type === "response.content_part.added" && object(event.part).type === "audio") {
      turn.hasAudio = true;
      if (turn.cancelled) this.cancelRemote(turn);
    } else if (type === "response.output_audio_transcript.delta" || type === "response.output_audio_transcript.done") {
      turn.hasAudio = true;
      if (turn.cancelled) { this.cancelRemote(turn); return; }
      turn.transcript = (type.endsWith(".done") ? string(event.transcript) : turn.transcript + string(event.delta)).slice(0, MAX_TEXT);
      this.emit({ type: "response-text", responseId, text: turn.transcript });
    } else if (type === "output_audio_buffer.started") {
      // Once drained/reconciled, this response cannot own the shared media track
      // again. Fail closed instead of clearing (and cancelling) a newer reply.
      if (turn.drained || turn.cleared || turn.reconciled) { this.fail("connection"); return; }
      turn.hasAudio = true;
      turn.playing = true;
      if (turn.cancelled) {
        if (this.audio) this.audio.muted = true;
        this.cancelRemote(turn);
      } else this.announcePlayback(turn);
    } else if (type === "output_audio_buffer.cleared") {
      turn.cleared = true;
      turn.playing = false;
      // Speech detection/manual interruption already muted the old output. A
      // delayed or repeated clear acknowledgement must not mute a newer reply.
      if (this.audio && this.latestTurn === turn.id) this.audio.muted = true;
      this.finishCancellation(turn);
    } else if (type === "output_audio_buffer.stopped") {
      turn.drained = true;
      turn.playing = false;
      if (turn.cancelled) this.finishCancellation(turn);
      else this.emit({ type: "playback-end", responseId });
    } else if (type === "response.done") {
      turn.generationDone = true;
      if (turn.cancelled) { this.cancelRemote(turn); return; }
      const status = string(response.status);
      if (status === "cancelled") { if (this.audio) this.audio.muted = true; return; }
      if (status !== "completed") { this.fail("connection"); return; }
      this.emit({ type: "response-complete", responseId });
      if (!turn.hasAudio) this.emit({ type: "playback-end", responseId });
    }
  }
}

export const createOpenAIRealtimeTransport = (): VoiceTransport => new OpenAIRealtimeTransport();
