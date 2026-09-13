import type { VoiceErrorCode, VoiceEvent, VoiceInterruption, VoiceTransport } from "./voice-types";

type ControlledEvent = VoiceEvent extends infer E ? E extends VoiceEvent ? Omit<E, "eventId"> & { eventId?: string } : never : never;

/** Explicit fixtures only. This transport neither captures audio nor invents replies. */
export class FakeVoiceTransport implements VoiceTransport {
  readonly mode = "test" as const;
  readonly supportsText = true;
  readonly submissions: { text: string; utteranceId: string }[] = [];
  readonly interruptions: VoiceInterruption[] = [];
  readonly reconciliations: VoiceInterruption[] = [];
  connectCalls = 0;
  disconnectCalls = 0;
  outputClearCount = 0;
  generationCancelCount = 0;
  acquiredTrackCount = 0;
  releasedTrackCount = 0;
  microphoneActive = false;
  outputActive = false;
  failInterrupt = false;
  private eventCounter = 0;
  private signal: AbortSignal | null = null;
  private onEvent: ((event: VoiceEvent) => void) | null = null;
  private lateEvent: ((event: VoiceEvent) => void) | null = null;
  private resolveConnect: (() => void) | null = null;
  private rejectConnect: ((error: unknown) => void) | null = null;
  private disconnected = false;
  private readonly cancelledResponses = new Set<string>();
  private readonly cancelledUtterances = new Set<string>();

  get listenerCount(): number { return this.onEvent ? 1 : 0; }

  connect(options: { signal: AbortSignal; onEvent: (event: VoiceEvent) => void }): Promise<void> {
    ++this.connectCalls;
    this.signal = options.signal;
    this.onEvent = options.onEvent;
    this.lateEvent = options.onEvent;
    options.signal.addEventListener("abort", this.handleAbort, { once: true });
    return new Promise((resolve, reject) => { this.resolveConnect = resolve; this.rejectConnect = reject; });
  }

  /** Represents an async permission grant, including one arriving after disconnect. */
  grantMicrophone(): void {
    if (this.microphoneActive) return;
    ++this.acquiredTrackCount;
    if (this.disconnected || this.signal?.aborted) { ++this.releasedTrackCount; return; }
    this.microphoneActive = true;
    this.emit({ type: "microphone", state: "on" });
  }

  completeConnection(): void {
    if (!this.disconnected && !this.signal?.aborted) this.emit({ type: "connected" });
    this.resolveConnect?.();
    this.resolveConnect = null;
    this.rejectConnect = null;
  }

  failConnection(code: VoiceErrorCode): void {
    this.rejectConnect?.({ code });
    this.resolveConnect = null;
    this.rejectConnect = null;
  }

  emit(event: ControlledEvent): void {
    if (this.disconnected || this.signal?.aborted) return;
    if ("responseId" in event && this.cancelledResponses.has(event.responseId)) return;
    if (event.type === "response-start" && this.cancelledUtterances.has(event.utteranceId)) return;
    if (event.type === "playback-start") this.outputActive = true;
    if (event.type === "playback-end") this.outputActive = false;
    this.onEvent?.({ ...event, eventId: event.eventId ?? `fake:${++this.eventCounter}` } as VoiceEvent);
  }

  /** Intentionally bypasses adapter guards to exercise the controller's stale callback guard. */
  emitLate(event: ControlledEvent): void {
    this.lateEvent?.({ ...event, eventId: event.eventId ?? `late:${++this.eventCounter}` } as VoiceEvent);
  }

  async submitText(text: string, utteranceId: string): Promise<void> {
    this.submissions.push({ text, utteranceId });
  }

  async interrupt(interruption: VoiceInterruption): Promise<void> {
    // This synchronous prefix models muting before any network cancellation.
    this.outputActive = false;
    ++this.outputClearCount;
    ++this.generationCancelCount;
    this.interruptions.push(interruption);
    this.cancelledUtterances.add(interruption.utteranceId);
    if (interruption.responseId) this.cancelledResponses.add(interruption.responseId);
    if (this.failInterrupt) throw new Error("Controlled cancellation failure");
    this.reconciliations.push(interruption);
  }

  disconnect(): void {
    if (this.disconnected) return;
    this.disconnected = true;
    ++this.disconnectCalls;
    this.outputActive = false;
    if (this.microphoneActive) ++this.releasedTrackCount;
    this.microphoneActive = false;
    this.signal?.removeEventListener("abort", this.handleAbort);
    this.onEvent = null;
    this.resolveConnect?.();
    this.resolveConnect = null;
    this.rejectConnect = null;
  }

  private handleAbort = (): void => { this.disconnect(); };
}
