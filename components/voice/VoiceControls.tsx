import type { ReactNode } from "react";
import type { VoiceSnapshot } from "./voice-types";

const TURN_LABELS = {
  listening: "Ready to listen",
  "user-speaking": "Listening",
  "awaiting-reply": "Waiting for reply",
  "assistant-speaking": "Speaking",
  interrupted: "Interrupted",
  settling: "Settling",
} as const;

const ERRORS = {
  "not-configured": "Voice is unavailable: local setup is needed. You can still type below.",
  "permission-denied": "Microphone access was denied. Allow it in your browser to retry, or type below.",
  "no-device": "No microphone was found. Connect one to retry, or type below.",
  unsupported: "Voice is unavailable here. Use a supported browser in local development, or type below.",
  connection: "The conversation could not stay connected. Try again, or type below.",
  playback: "Audio could not play. Try starting again, or type below.",
} as const;

export function getVoiceStatus(voice: VoiceSnapshot): string {
  if (voice.session === "connecting") return "Connecting";
  if (voice.session === "stopping") return "Ending conversation";
  if (voice.session === "connected") return TURN_LABELS[voice.turn];
  if (voice.error === "permission-denied") return "Microphone permission denied";
  if (voice.error === "not-configured" || voice.error === "unsupported") return "Voice unavailable";
  if (voice.error) return "Conversation error";
  return voice.mode === "unavailable" ? "Voice unavailable" : "Conversation ended";
}

interface VoiceControlsProps {
  children?: ReactNode;
  voice: VoiceSnapshot;
  onStart: () => void;
  onEnd: () => void;
  onInterrupt: () => void;
}

export function VoiceControls({ children, voice, onStart, onEnd, onInterrupt }: VoiceControlsProps) {
  const active = voice.session === "connecting" || voice.session === "connected" || voice.session === "stopping";
  return (
    <section className="voice-controls" aria-label="Voice conversation">
      <p id="voice-disclosure" className="voice-controls__disclosure">
        Live voice with OpenAI. Starting sends microphone audio and conversation text
        to OpenAI for remote processing and plays an AI-generated voice. End to stop.
      </p>
      <div className="voice-controls__actions">
        <button type="button" onClick={active ? onEnd : onStart} aria-describedby="voice-disclosure">
          {active ? "End conversation" : "Start conversation"}
        </button>
        {active && (
          <button type="button" onClick={onInterrupt} disabled={!voice.canInterrupt}>
            Interrupt<span className="voice-controls__shortcut"> · Esc</span>
          </button>
        )}
        <p role="status">
          {getVoiceStatus(voice)} · microphone {voice.microphone === "requesting" ? "permission pending" : voice.microphone}
        </p>
        {children}
      </div>
      {voice.error && <p className="voice-controls__notice" role="alert">{ERRORS[voice.error]}</p>}
    </section>
  );
}

export function VoiceTranscript({ voice }: { voice: VoiceSnapshot }) {
  return (
    <div className="voice-transcript">
      <ol aria-label="Session transcript" aria-live="polite" aria-relevant="additions text">
        {voice.transcript.map((message) => (
          <li key={`${message.role}:${message.id}`}>
            <span>{message.role === "user" ? "You" : "SIGNAL"}</span>
            <p>{message.text}{message.alignment === "generated" ? (
              <small> · generated transcript{message.interrupted ? " · interrupted; may include unplayed words" : " · may run ahead of audio"}</small>
            ) : message.interrupted && <small> · interrupted</small>}</p>
          </li>
        ))}
      </ol>
      {voice.interimUser && <p className="voice-transcript__interim">{voice.interimUser}<span> · hearing…</span></p>}
      {!voice.transcript.length && !voice.interimUser && <p className="voice-transcript__empty">Your conversation will appear here for this session.</p>}
    </div>
  );
}
