"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import {
  createSignalRuntimeState,
  reduceSignalRuntimeEvent,
} from "@/components/signal/signal-events";
import type {
  SignalInterruptionReason,
  SignalRuntimeEvent,
} from "@/components/signal/signal-events";
import type { SignalBehavior } from "@/components/signal/signal-types";
import { SIGNAL_PRESETS } from "@/components/signal/signal-presets";
import { DEMO_RESPONSE_PROVIDER, SignalResponseRunner } from "@/components/signal/signal-response";
import type { SignalDemoScenario, SignalResponseRequest } from "@/components/signal/signal-response";
import { adaptSignalExpressionToRenderIntent } from "@/components/signal/signal-render-intent";
import type { SignalRenderIntent } from "@/components/signal/signal-render-intent";
import type { OscillatorParameters } from "@/components/signal/signal-types";
import { VoiceController } from "@/components/voice/voice-controller";
import { getVoiceBehavior, getVoiceExpression, getVoiceOscillatorParameters } from "@/components/voice/voice-expression";
import type { VoiceSnapshot, VoiceTransportFactory } from "@/components/voice/voice-types";

const LISTENING_SETTLE_MS = 720;
const COMPLETION_HOLD_MS = 2_400;
const DEMO_PROMPTS = {
  conversation: "What is Signal?",
  interruption: "Give me something to interrupt.",
  recovery: "Show me how a connection recovers.",
} as const satisfies Record<SignalDemoScenario, string>;

type PendingTimer = ReturnType<typeof setTimeout>;

function ownsVoiceInput(voice: VoiceSnapshot): boolean {
  return voice.session === "connecting" || voice.session === "connected" || voice.session === "stopping";
}

function getRuntimeTimestamp(): number {
  return performance.now();
}

export interface SignalController {
  readonly voice: VoiceSnapshot;
  readonly voiceActive: boolean;
  readonly voiceRenderIntent: SignalRenderIntent | null;
  readonly voiceOscillatorParameters: OscillatorParameters | null;
  readonly startConversation: () => void;
  readonly endConversation: () => void;
  readonly interruptConversation: () => void;
  readonly behavior: SignalBehavior;
  readonly isListeningSettled: boolean;
  readonly prompt: string;
  readonly response: string;
  readonly lastPrompt: string;
  readonly responseStatus: string;
  readonly isBusy: boolean;
  readonly error: string | null;
  readonly handleBlur: () => void;
  readonly handleFocus: () => void;
  readonly handlePromptChange: (value: string) => void;
  readonly selectBehavior: (behavior: SignalBehavior) => void;
  readonly submit: () => void;
  readonly interrupt: () => void;
  readonly retry: () => void;
  readonly startScenario: (scenario: SignalDemoScenario) => void;
}

export function useSignalController(voiceTransportFactory?: VoiceTransportFactory): SignalController {
  // One product controller arbitrates voice and the local scripted demo.
  // The factory is fixed for this mounted controller; sessions get fresh adapters.
  const [voiceController] = useState(() => new VoiceController(voiceTransportFactory));
  const voice = useSyncExternalStore(voiceController.subscribe, voiceController.getSnapshot, voiceController.getSnapshot);
  const voiceActive = ownsVoiceInput(voice);
  const voiceMotion = useMemo(() => {
    if (!voiceActive) return null;
    const behavior = getVoiceBehavior(voice);
    const renderIntent = {
      ...adaptSignalExpressionToRenderIntent(getVoiceExpression(voice)),
      secondaryPathWeight: 0,
      fieldInfluence: 0,
    };
    return {
      behavior,
      renderIntent,
      oscillator: voice.turn === "listening" || voice.session !== "connected"
        ? null
        : getVoiceOscillatorParameters(SIGNAL_PRESETS[behavior].oscillator, renderIntent),
    };
  }, [voice, voiceActive]);
  const [behavior, setBehavior] = useState<SignalBehavior>("presence");
  const [isListeningSettled, setIsListeningSettled] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [response, setResponse] = useState("");
  const [lastPrompt, setLastPrompt] = useState("");
  const [responseStatus, setResponseStatus] = useState("Ready for your input.");
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [responseRunner] = useState(() => new SignalResponseRunner());
  const lastRequestRef = useRef<SignalResponseRequest | null>(null);
  const timersRef = useRef<Set<PendingTimer>>(new Set());
  const runIdRef = useRef(0);
  const runtimeStateRef = useRef(createSignalRuntimeState());
  const sequenceActiveRef = useRef(false);

  const dispatchRuntimeEvent = useCallback((event: SignalRuntimeEvent) => {
    const transition = reduceSignalRuntimeEvent(runtimeStateRef.current, event);
    runtimeStateRef.current = transition.state;
    return transition.accepted;
  }, []);

  const clearTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      clearTimeout(timer);
    }

    timersRef.current.clear();
  }, []);

  const cancelPending = useCallback((reason: SignalInterruptionReason) => {
    const activeRunId = runtimeStateRef.current.activeRunId;

    if (activeRunId !== null) {
      dispatchRuntimeEvent({
        type: "interrupt",
        timestamp: getRuntimeTimestamp(),
        runId: activeRunId,
        reason,
      });
    }

    runIdRef.current += 1;
    sequenceActiveRef.current = false;
    responseRunner.cancel();
    setIsBusy(false);
    clearTimers();
    return runIdRef.current;
  }, [clearTimers, dispatchRuntimeEvent, responseRunner]);

  const schedule = useCallback(
    (runId: number, callback: () => void, delayMs: number) => {
      const timer = setTimeout(() => {
        timersRef.current.delete(timer);

        if (runId === runIdRef.current) {
          callback();
        }
      }, delayMs);
      timersRef.current.add(timer);
    },
    [],
  );

  const resetSimulationCopy = useCallback(() => {
    setResponse("");
    setLastPrompt("");
    setError(null);
    setResponseStatus("Ready for your input.");
  }, []);

  const handleFocus = useCallback(() => {
    // Moving focus into the composer must not discard or interrupt output.
    if (ownsVoiceInput(voiceController.getSnapshot()) || sequenceActiveRef.current) return;
    cancelPending("user-input");
    dispatchRuntimeEvent({
      type: "focus",
      timestamp: getRuntimeTimestamp(),
    });
    setIsListeningSettled(false);
    setBehavior("attention");
  }, [cancelPending, dispatchRuntimeEvent, voiceController]);

  const handlePromptChange = useCallback(
    (value: string) => {
      if (ownsVoiceInput(voiceController.getSnapshot())) {
        setPrompt(value);
        return;
      }
      const interrupted = sequenceActiveRef.current;
      const runId = cancelPending("user-input");
      const hasText = value.trim().length > 0;
      const inputDelta = value.length - prompt.length;
      const eventType =
        prompt.length === 0 && value.length > 0
          ? "input-start"
          : "input-update";

      dispatchRuntimeEvent({
        type: eventType,
        timestamp: getRuntimeTimestamp(),
        inputLength: value.length,
        inputDelta,
      });

      setPrompt(value);
      setError(null);
      if (interrupted) setResponseStatus("Interrupted. Ready for your next request.");
      setIsListeningSettled(false);
      setBehavior(hasText ? "listening" : "attention");

      if (hasText) {
        schedule(
          runId,
          () => {
            const accepted = dispatchRuntimeEvent({
              type: "input-pause",
              timestamp: getRuntimeTimestamp(),
              inputLength: value.length,
              pauseDurationMs: LISTENING_SETTLE_MS,
            });

            if (accepted) {
              setIsListeningSettled(true);
            }
          },
          LISTENING_SETTLE_MS,
        );
      }
    },
    [
      cancelPending,
      dispatchRuntimeEvent,
      prompt.length,
      schedule,
      voiceController,
    ],
  );

  const handleBlur = useCallback(() => {
    if (ownsVoiceInput(voiceController.getSnapshot())) return;
    if (sequenceActiveRef.current || behavior === "completion") {
      return;
    }

    dispatchRuntimeEvent({
      type: "blur",
      timestamp: getRuntimeTimestamp(),
      inputLength: prompt.length,
    });
    setIsListeningSettled(prompt.trim().length > 0);
    setBehavior(prompt.trim().length > 0 ? "listening" : "presence");
  }, [behavior, dispatchRuntimeEvent, prompt, voiceController]);

  const selectBehavior = useCallback(
    (nextBehavior: SignalBehavior) => {
      voiceController.end();
      cancelPending("manual-override");
      setIsListeningSettled(false);
      setBehavior(nextBehavior);
      setResponseStatus("Manual behavior selected for visual QA.");
    },
    [cancelPending, voiceController],
  );

  const startRequest = useCallback((request: SignalResponseRequest) => {
    if (!request.prompt.trim() || ownsVoiceInput(voiceController.getSnapshot())) return;
    const runId = cancelPending("new-submission");
    const submittedAt = getRuntimeTimestamp();
    if (!dispatchRuntimeEvent({
      type: "submit",
      timestamp: submittedAt,
      runId,
      inputLength: request.prompt.length,
    })) return;

    dispatchRuntimeEvent({ type: "processing-start", timestamp: submittedAt, runId });
    lastRequestRef.current = request;
    sequenceActiveRef.current = true;
    setIsBusy(true);
    setPrompt("");
    setLastPrompt(request.prompt);
    setResponse("");
    setError(null);
    setResponseStatus("Preparing a scripted reply.");
    setIsListeningSettled(false);
    setBehavior("reasoning");
    let streamedCharacters = 0;
    let streamStartedAt = submittedAt;

    void responseRunner.start(DEMO_RESPONSE_PROVIDER, request, {
      onStart() {
        streamStartedAt = getRuntimeTimestamp();
        if (!dispatchRuntimeEvent({
          type: "stream-start",
          timestamp: streamStartedAt,
          runId,
          elapsedMs: streamStartedAt - submittedAt,
        })) return;
        setBehavior("responding");
        setResponseStatus("Responding. Type or press Escape to interrupt.");
      },
      onDelta(text) {
        const timestamp = getRuntimeTimestamp();
        const elapsedMs = timestamp - streamStartedAt;
        streamedCharacters += text.length;
        if (dispatchRuntimeEvent({
          type: "stream-update",
          timestamp,
          runId,
          characterDelta: text.length,
          elapsedMs,
          streamRate: elapsedMs > 0 ? streamedCharacters / (elapsedMs / 1_000) : undefined,
        })) setResponse((current) => current + text);
      },
      onComplete() {
        const timestamp = getRuntimeTimestamp();
        if (!dispatchRuntimeEvent({
          type: "stream-complete",
          timestamp,
          runId,
          elapsedMs: timestamp - streamStartedAt,
        })) return;
        sequenceActiveRef.current = false;
        setIsBusy(false);
        setBehavior("completion");
        setResponseStatus("Scripted response complete.");
        schedule(runId, () => {
          if (dispatchRuntimeEvent({ type: "presence", timestamp: getRuntimeTimestamp() })) {
            setBehavior("presence");
          }
        }, COMPLETION_HOLD_MS);
      },
      onError() {
        if (!dispatchRuntimeEvent({
          type: "interrupt",
          timestamp: getRuntimeTimestamp(),
          runId,
          reason: "external",
        })) return;
        sequenceActiveRef.current = false;
        setIsBusy(false);
        setBehavior("presence");
        setResponseStatus("Response interrupted. Your request is ready to retry.");
        setError("This connection failure is part of the demo. Retry to continue with the same request.");
      },
    });
  }, [cancelPending, dispatchRuntimeEvent, responseRunner, schedule, voiceController]);

  const submit = useCallback(() => {
    const submittedPrompt = prompt.trim();
    if (!submittedPrompt) return;
    if (ownsVoiceInput(voiceController.getSnapshot())) {
      if (voiceController.submitText(submittedPrompt)) setPrompt("");
      return;
    }
    startRequest({ prompt: submittedPrompt, attempt: 0 });
  }, [prompt, startRequest, voiceController]);

  const interrupt = useCallback(() => {
    if (!sequenceActiveRef.current || ownsVoiceInput(voiceController.getSnapshot())) return;
    const runId = cancelPending("cancelled");
    setBehavior("completion");
    setResponseStatus("Interrupted. Ready for your next request.");
    schedule(runId, () => {
      if (dispatchRuntimeEvent({ type: "presence", timestamp: getRuntimeTimestamp() })) {
        setBehavior("presence");
      }
    }, 800);
  }, [cancelPending, dispatchRuntimeEvent, schedule, voiceController]);

  const retry = useCallback(() => {
    const previous = lastRequestRef.current;
    if (previous) startRequest({ ...previous, attempt: previous.attempt + 1 });
  }, [startRequest]);

  const startScenario = useCallback((scenario: SignalDemoScenario) => {
    startRequest({ prompt: DEMO_PROMPTS[scenario], scenario, attempt: 0 });
  }, [startRequest]);

  const startConversation = useCallback(() => {
    cancelPending("manual-override");
    resetSimulationCopy();
    setBehavior("presence");
    setIsListeningSettled(false);
    void voiceController.start();
  }, [cancelPending, resetSimulationCopy, voiceController]);

  const endConversation = useCallback(() => {
    voiceController.end();
    setBehavior("presence");
    setIsListeningSettled(false);
  }, [voiceController]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && voiceController.getSnapshot().canInterrupt) {
        event.preventDefault();
        voiceController.interrupt();
      } else if (event.key === "Escape" && sequenceActiveRef.current) {
        event.preventDefault();
        interrupt();
      }
    };
    const onVisibility = () => {
      if (!document.hidden) return;
      if (ownsVoiceInput(voiceController.getSnapshot())) endConversation();
      else interrupt();
    };
    const onPageHide = () => {
      voiceController.end();
      interrupt();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      voiceController.end();
    };
  }, [endConversation, interrupt, voiceController]);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      responseRunner.cancel();
      clearTimers();
    };
  }, [clearTimers, responseRunner]);

  return {
    voice,
    voiceActive,
    voiceRenderIntent: voiceMotion?.renderIntent ?? null,
    voiceOscillatorParameters: voiceMotion?.oscillator ?? null,
    startConversation,
    endConversation,
    interruptConversation: voiceController.interrupt,
    behavior: voiceMotion?.behavior ?? behavior,
    isListeningSettled,
    prompt,
    response,
    lastPrompt,
    responseStatus,
    isBusy,
    error,
    handleBlur,
    handleFocus,
    handlePromptChange,
    selectBehavior,
    submit,
    interrupt,
    retry,
    startScenario,
  };
}
