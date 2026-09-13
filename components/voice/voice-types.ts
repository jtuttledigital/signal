/** Provider payloads stop at this boundary. No audio or provider state enters SignalEngine. */
export type VoiceSessionPhase = "disconnected" | "connecting" | "connected" | "stopping" | "error";
export type VoiceTurnPhase = "listening" | "user-speaking" | "awaiting-reply" | "assistant-speaking" | "interrupted" | "settling";
export type VoiceMicrophoneState = "off" | "requesting" | "on";
export type VoiceErrorCode = "not-configured" | "permission-denied" | "no-device" | "unsupported" | "connection" | "playback";

export interface VoiceMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly interrupted?: boolean;
  /** Generated transcripts may include words that were never played. */
  readonly alignment?: "heard" | "generated";
}

export interface VoiceSnapshot {
  readonly sessionId: number;
  readonly session: VoiceSessionPhase;
  readonly turn: VoiceTurnPhase;
  readonly microphone: VoiceMicrophoneState;
  readonly mode: "unavailable" | "test" | "live";
  readonly supportsText: boolean;
  readonly canInterrupt: boolean;
  readonly error: VoiceErrorCode | null;
  readonly transcript: readonly VoiceMessage[];
  readonly interimUser: string;
}

type Event<Payload> = Readonly<{ eventId: string } & Payload>;
export type VoiceEvent = Event<
  | { type: "connected" }
  | { type: "microphone"; state: VoiceMicrophoneState }
  | { type: "speech-start"; utteranceId: string }
  | { type: "speech-end"; utteranceId: string }
  | { type: "user-transcript"; utteranceId: string; text: string; final: boolean }
  | { type: "response-start"; responseId: string; utteranceId: string }
  | { type: "response-text"; responseId: string; text: string }
  | { type: "response-complete"; responseId: string }
  | { type: "playback-start"; responseId: string }
  // Supply only text known to have been heard, never a generated-text estimate.
  | { type: "playback-progress"; responseId: string; heardText: string; audioEndMs: number }
  // Offsets may be omitted only when the transport reconciles history itself.
  | { type: "playback-end"; responseId: string; heardText?: string; audioEndMs?: number }
  | { type: "error"; code: VoiceErrorCode }
>;

export interface VoiceInterruption {
  readonly utteranceId: string;
  readonly responseId: string | null;
  readonly reason: "speech" | "manual" | "text";
  /** Present only for transports with verified playback alignment. */
  readonly heardText?: string;
  readonly audioEndMs?: number;
}

/**
 * A new adapter is created for every session. connect owns acquisition and must
 * release late-granted resources when signal is aborted. disconnect is synchronous,
 * idempotent, and releases ALL local resources even during connect.
 *
 * interrupt MUST clear/mute output synchronously, then cancel generation and
 * reconcile unheard history before resolving. Adapters serialize reconciliation
 * before the next reply and normalize provider VAD (no competing silence timer).
 * Audio stays in the adapter; generation completion does not mean playback drained.
 * Normalize speech-start before that utterance's transcripts, speech-end before
 * response-start, and at most one response-start per utterance. Playback progress
 * carries cumulative heardText and monotonic audioEndMs for that response.
 * Provider-managed history does not require client word alignment: response-text
 * remains a generated transcript, and interruption omits heardText/audioEndMs.
 * Speech may already trigger provider cancellation; manual and typed interruption
 * must explicitly stop output and reconcile history through the provider.
 */
export interface VoiceTransport {
  readonly mode: "test" | "live";
  readonly supportsText: boolean;
  readonly historyReconciliation?: "provider";
  connect(options: { signal: AbortSignal; onEvent: (event: VoiceEvent) => void }): Promise<void>;
  submitText(text: string, utteranceId: string): Promise<void>;
  interrupt(interruption: VoiceInterruption): Promise<void>;
  disconnect(): void;
}

export type VoiceTransportFactory = () => VoiceTransport;
