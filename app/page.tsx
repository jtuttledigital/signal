"use client";

import Link from "next/link";
import type { FormEvent, KeyboardEvent } from "react";

import { SignalCanvas } from "@/components/signal/SignalCanvas";
import { SignalColorToggle } from "@/components/signal/SignalAppearance";
import type { SignalBehavior } from "@/components/signal/signal-types";
import { useSignalController } from "@/hooks/useSignalController";
import { getVoiceStatus, VoiceControls, VoiceTranscript } from "@/components/voice/VoiceControls";
import { createOpenAIRealtimeTransport } from "@/components/voice/openai-realtime-transport";

const PRODUCT_BEHAVIOR_LABELS = {
  presence: "Present",
  attention: "Attentive",
  listening: "Listening",
  reasoning: "Reasoning",
  responding: "Responding",
  completion: "Complete",
} as const satisfies Record<SignalBehavior, string>;

export default function ProductPage() {
  const {
    behavior,
    isListeningSettled,
    prompt,
    response,
    lastPrompt,
    isBusy,
    error,
    responseStatus,
    interrupt,
    retry,
    startScenario,
    handleBlur,
    handleFocus,
    handlePromptChange,
    submit,
    voice,
    voiceActive,
    voiceRenderIntent,
    voiceOscillatorParameters,
    startConversation,
    endConversation,
    interruptConversation,
  } = useSignalController(createOpenAIRealtimeTransport);
  const canSubmit = prompt.trim().length > 0 && (!voiceActive || (voice.session === "connected" && voice.supportsText));
  const showTranscript = voiceActive;
  const responseCopy =
    response ||
    (behavior === "reasoning"
      ? "Preparing a scripted response…"
      : "Start with a message, or try one of the interaction studies below.");

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <main className="product-shell">
      <header className="product-header">
        <h1 className="sr-only">SIGNAL — An interaction study by John Tuttle</h1>
        <Link className="wordmark" href="/" aria-label="SIGNAL home">
          SIGNAL
        </Link>
        <nav className="product-nav" aria-label="Main navigation">
          <SignalColorToggle />
          <Link className="system-link" href="/about">About</Link>
          <Link className="system-link" href="/system">System ↗</Link>
        </nav>
      </header>

      <section className="product-signal" aria-labelledby="active-behavior">
        <SignalCanvas
          behavior={behavior}
          settled={isListeningSettled}
          renderIntent={voiceRenderIntent}
          oscillatorParameters={voiceOscillatorParameters}
        />
        <p className="behavior-status" aria-live="polite">
          <span className="behavior-status__indicator" aria-hidden="true" />
          <span id="active-behavior">
            {voiceActive ? getVoiceStatus(voice) : PRODUCT_BEHAVIOR_LABELS[behavior]}
          </span>
        </p>
      </section>

      <section
        className="response-region"
        aria-labelledby="response-region-title"
      >
        <div className="response-region__heading">
          <h2 id="response-region-title">{showTranscript || lastPrompt ? "Conversation" : "A conversation in motion"}</h2>
          <p>{showTranscript
            ? `${voice.session === "connected" ? "Live with OpenAI" : "Connecting to OpenAI"} · transcript kept only in this page`
            : "Scripted demo · simulated locally · no AI or microphone"}</p>
        </div>
        {showTranscript ? <VoiceTranscript voice={voice} /> : (
          <>
            {lastPrompt && <p className="last-prompt">{lastPrompt}</p>}
            <output aria-live="off">{responseCopy}</output>
            {error && (
              <div className="response-error">
                <p>{error}</p>
                <button type="button" onClick={retry}>Retry request ↗</button>
              </div>
            )}
            <p className="sr-only" role="status" aria-atomic="true">
              {responseStatus}{responseStatus === "Scripted response complete." ? ` ${response}` : ""}
            </p>
          </>
        )}
      </section>

      <div className="composer-region">
        {!voiceActive && (
          <div className="demo-prompts" role="group" aria-label="Try a scripted interaction">
            <button type="button" onClick={() => startScenario("conversation")}>Meet Signal ↗</button>
            <button type="button" onClick={() => startScenario("interruption")}>Try interruption ↗</button>
            <button type="button" onClick={() => startScenario("recovery")}>Try recovery ↗</button>
          </div>
        )}
        <form
        className="prompt-composer"
        aria-label="Ask SIGNAL"
        onSubmit={handleSubmit}
      >
        <label className="sr-only" htmlFor="signal-prompt">
          Ask SIGNAL anything
        </label>
        <textarea
          id="signal-prompt"
          name="prompt"
          rows={1}
          maxLength={1000}
          value={prompt}
          placeholder={voiceActive ? "Send a message to the conversation" : "Type a message"}
          onBlur={handleBlur}
          onChange={(event) => handlePromptChange(event.target.value)}
          onFocus={handleFocus}
          onKeyDown={handleKeyDown}
        />
        {isBusy && !voiceActive ? <button type="button" className="interrupt-button" onClick={interrupt}>
          Interrupt <span aria-hidden="true">↙</span>
        </button> : <button type="submit" disabled={!canSubmit}>
          Send
          <span aria-hidden="true">↗</span>
        </button>}
      </form>
      <p className="composer-hint">
        Enter to send · Shift+Enter for a new line{!voiceActive && " · Esc to interrupt"}
      </p>
      </div>
      {process.env.NODE_ENV === "development" && <VoiceControls
        voice={voice}
        onStart={startConversation}
        onEnd={endConversation}
        onInterrupt={interruptConversation}
      />}
      <footer className="product-footer">
        <span>JT / INTERACTION STUDIES</span>
        <a href="https://www.johntuttle.cv/" target="_blank" rel="noreferrer">John Tuttle ↗</a>
      </footer>
    </main>
  );
}
