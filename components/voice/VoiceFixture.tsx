"use client";

import { useCallback, useRef } from "react";
import { SignalCanvas } from "@/components/signal/SignalCanvas";
import { useSignalController } from "@/hooks/useSignalController";
import { FakeVoiceTransport } from "./fake-voice-transport";
import { getVoiceStatus, VoiceTranscript } from "./VoiceControls";

/** Lab-only transport fixture. Never mounted or imported by the product route. */
export function VoiceFixture() {
  const transport = useRef<FakeVoiceTransport | null>(null);
  const turn = useRef(0);
  const factory = useCallback(() => {
    const next = new FakeVoiceTransport();
    transport.current = next;
    return next;
  }, []);
  const signal = useSignalController(factory);
  const connected = signal.voice.session === "connected";
  const utteranceId = () => `fixture-user:${turn.current}`;
  const responseId = () => `fixture-reply:${turn.current}`;
  const start = () => {
    turn.current = 0;
    signal.startConversation();
    transport.current?.grantMicrophone();
    transport.current?.completeConnection();
  };

  return (
    <section id="voice-fixture" className="voice-fixture" data-voice-session={signal.voice.session} data-voice-turn={signal.voice.turn}>
      <p className="system-eyebrow">Voice lifecycle · deterministic fixture</p>
      <h2>Conversation timing</h2>
      <p>
        Test events only · no microphone, audio playback or model. This fixture
        exercises the same controller as the product. Generation ending leaves
        the signal responding until playback drains. New speech, Interrupt and
        Escape cancel through the same path. Hiding this page ends the session.
      </p>
      <SignalCanvas behavior={signal.behavior} renderIntent={signal.voiceRenderIntent} oscillatorParameters={signal.voiceOscillatorParameters} />
      <p role="status">Test fixture · {getVoiceStatus(signal.voice)} · simulated microphone {signal.voice.microphone}</p>
      <div className="voice-fixture__actions">
        <button type="button" onClick={start} disabled={connected}>Start fixture</button>
        <button type="button" disabled={!connected} onClick={() => {
          ++turn.current;
          transport.current?.emit({ type: "speech-start", utteranceId: utteranceId() });
          transport.current?.emit({ type: "user-transcript", utteranceId: utteranceId(), text: turn.current === 1 ? "Tell me about SIGNAL" : "Keep it brief", final: false });
        }}>User speaks</button>
        <button type="button" disabled={!connected} onClick={() => {
          transport.current?.emit({ type: "speech-end", utteranceId: utteranceId() });
          transport.current?.emit({ type: "user-transcript", utteranceId: utteranceId(), text: turn.current === 1 ? "Tell me about SIGNAL." : "Keep it brief.", final: true });
        }}>User pauses</button>
        <button type="button" disabled={!connected} onClick={() => {
          transport.current?.emit({ type: "response-start", responseId: responseId(), utteranceId: utteranceId() });
          transport.current?.emit({ type: "response-text", responseId: responseId(), text: "SIGNAL is a continuous visual language for interaction." });
        }}>Queue reply</button>
        <button type="button" disabled={!connected} onClick={() => {
          transport.current?.emit({ type: "playback-start", responseId: responseId() });
          transport.current?.emit({ type: "playback-progress", responseId: responseId(), heardText: "SIGNAL is a continuous", audioEndMs: 600 });
        }}>Begin playback</button>
        <button type="button" disabled={!connected} onClick={() => transport.current?.emit({ type: "response-complete", responseId: responseId() })}>Finish generation</button>
        <button type="button" disabled={!connected} onClick={() => transport.current?.emit({ type: "playback-end", audioEndMs: 2000, responseId: responseId(), heardText: "SIGNAL is a continuous visual language for interaction." })}>Drain playback</button>
        <button type="button" onClick={signal.interruptConversation} disabled={!signal.voice.canInterrupt}>Interrupt</button>
        <button type="button" onClick={signal.endConversation} disabled={!signal.voiceActive}>End fixture</button>
      </div>
      <VoiceTranscript voice={signal.voice} />
    </section>
  );
}
