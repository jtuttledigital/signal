"use client";

import { useCallback, useRef, useState } from "react";
import { SignalCanvas } from "@/components/signal/SignalCanvas";
import { useSignalController } from "@/hooks/useSignalController";
import { FakeVoiceTransport } from "./fake-voice-transport";
import { getVoiceStatus, VoiceTranscript } from "./VoiceControls";
import type { VoiceSnapshot } from "./voice-types";

interface FixtureReply {
  queued: boolean;
  playbackStarted: boolean;
  generationFinished: boolean;
  playbackDrained: boolean;
}

const EMPTY_REPLY: FixtureReply = {
  queued: false,
  playbackStarted: false,
  generationFinished: false,
  playbackDrained: false,
};

function getFixtureGuidance(voice: VoiceSnapshot, reply: FixtureReply): string {
  if (voice.session !== "connected") return "Choose Start fixture, then User speaks to begin a simulated turn.";
  if (voice.turn === "user-speaking") return "Choose User pauses to finish the input and wait for a reply.";
  if (voice.turn === "interrupted") return "Reply cancelled. Choose User speaks to start a fresh turn; cancelled output cannot resume.";
  if (voice.turn === "settling") return "Generation and playback have both finished. The signal settles back to presence.";
  if (voice.turn === "listening") return "Choose User speaks to begin a new turn. Each reply needs a fresh user turn.";
  if (!reply.queued) return "Choose Queue reply to prepare the response. The signal waits until playback begins.";
  if (!reply.playbackStarted) return reply.generationFinished
    ? "Generation finished before playback. Choose Begin playback to start the responding motion."
    : "Reply queued. Choose Begin playback to start the responding motion.";
  if (reply.playbackDrained) return "Playback drained. Choose Finish generation to complete this turn.";
  if (reply.generationFinished) return "Generation finished; playback is still active. Choose Drain playback to complete this turn.";
  return "Playback active. Choose Finish generation and Drain playback in either order, or interrupt the reply.";
}

/** Lab-only transport fixture. Never mounted or imported by the product route. */
export function VoiceFixture() {
  const transport = useRef<FakeVoiceTransport | null>(null);
  const turn = useRef(0);
  const [reply, setReply] = useState<FixtureReply>(EMPTY_REPLY);
  const factory = useCallback(() => {
    const next = new FakeVoiceTransport();
    transport.current = next;
    return next;
  }, []);
  const signal = useSignalController(factory);
  const connected = signal.voice.session === "connected";
  const canQueueReply = connected && signal.voice.turn === "awaiting-reply" &&
    signal.voice.canInterrupt && !reply.queued;
  const activeReply = connected && signal.voice.canInterrupt && reply.queued &&
    (signal.voice.turn === "awaiting-reply" || signal.voice.turn === "assistant-speaking");
  const canBeginPlayback = activeReply && !reply.playbackStarted && !reply.playbackDrained;
  const canFinishGeneration = activeReply && !reply.generationFinished;
  const canDrainPlayback = activeReply && reply.playbackStarted && !reply.playbackDrained;
  const utteranceId = () => `fixture-user:${turn.current}`;
  const responseId = () => `fixture-reply:${turn.current}`;
  const start = () => {
    turn.current = 0;
    setReply(EMPTY_REPLY);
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
      <p id="voice-fixture-guidance" aria-live="polite" aria-atomic="true">{getFixtureGuidance(signal.voice, reply)}</p>
      <div className="voice-fixture__actions" role="group" aria-label="Voice fixture events" aria-describedby="voice-fixture-guidance">
        <button type="button" onClick={start} disabled={signal.voiceActive}>Start fixture</button>
        <button type="button" disabled={!connected || signal.voice.turn === "user-speaking"} onClick={() => {
          ++turn.current;
          setReply(EMPTY_REPLY);
          transport.current?.emit({ type: "speech-start", utteranceId: utteranceId() });
          transport.current?.emit({ type: "user-transcript", utteranceId: utteranceId(), text: turn.current === 1 ? "Tell me about SIGNAL" : "Keep it brief", final: false });
        }}>User speaks</button>
        <button type="button" disabled={!connected || signal.voice.turn !== "user-speaking"} onClick={() => {
          transport.current?.emit({ type: "speech-end", utteranceId: utteranceId() });
          transport.current?.emit({ type: "user-transcript", utteranceId: utteranceId(), text: turn.current === 1 ? "Tell me about SIGNAL." : "Keep it brief.", final: true });
        }}>User pauses</button>
        <button type="button" disabled={!canQueueReply} onClick={() => {
          transport.current?.emit({ type: "response-start", responseId: responseId(), utteranceId: utteranceId() });
          transport.current?.emit({ type: "response-text", responseId: responseId(), text: "SIGNAL is a continuous visual language for interaction." });
          setReply((current) => ({ ...current, queued: true }));
        }}>Queue reply</button>
        <button type="button" disabled={!canBeginPlayback} onClick={() => {
          transport.current?.emit({ type: "playback-start", responseId: responseId() });
          transport.current?.emit({ type: "playback-progress", responseId: responseId(), heardText: "SIGNAL is a continuous", audioEndMs: 600 });
          setReply((current) => ({ ...current, playbackStarted: true }));
        }}>Begin playback</button>
        <button type="button" disabled={!canFinishGeneration} onClick={() => {
          transport.current?.emit({ type: "response-complete", responseId: responseId() });
          setReply((current) => ({ ...current, generationFinished: true }));
        }}>Finish generation</button>
        <button type="button" disabled={!canDrainPlayback} onClick={() => {
          transport.current?.emit({ type: "playback-end", audioEndMs: 2000, responseId: responseId(), heardText: "SIGNAL is a continuous visual language for interaction." });
          setReply((current) => ({ ...current, playbackDrained: true }));
        }}>Drain playback</button>
        <button type="button" onClick={signal.interruptConversation} disabled={!signal.voice.canInterrupt}>Interrupt</button>
        <button type="button" onClick={signal.endConversation} disabled={!signal.voiceActive}>End fixture</button>
      </div>
      <VoiceTranscript voice={signal.voice} />
    </section>
  );
}
