import type { SignalExpressionTargets } from "../signal/signal-expression";
import type { SignalRenderIntent } from "../signal/signal-render-intent";
import type { OscillatorParameters, SignalBehavior } from "../signal/signal-types";
import type { VoiceSnapshot, VoiceTurnPhase } from "./voice-types";

const BASELINE: SignalExpressionTargets = {
  energy: 0.18, coherence: 0.88, convergence: 0.68, branching: 0,
  focus: 0.28, continuity: 0.96, complexity: 0.08, persistence: 0.64,
};

const EXPRESSIONS: Record<VoiceTurnPhase, Partial<SignalExpressionTargets>> = {
  listening: {},
  "user-speaking": { energy: 0.46, coherence: 0.76, convergence: 0.42, focus: 0.74, complexity: 0.28 },
  "awaiting-reply": { energy: 0.25, coherence: 0.9, convergence: 0.58, focus: 0.78, complexity: 0.1 },
  "assistant-speaking": { energy: 0.4, coherence: 0.92, convergence: 0.76, focus: 0.8, complexity: 0.18 },
  interrupted: { energy: 0.26, coherence: 0.86, convergence: 0.56, focus: 0.76, complexity: 0.12 },
  settling: { energy: 0.2, coherence: 0.98, convergence: 0.96, focus: 0.5, complexity: 0.06 },
};

/** Accepted observable turn state → expression. No inferred reasoning or waveform. */
export function getVoiceExpression(snapshot: VoiceSnapshot): SignalExpressionTargets {
  return {
    ...BASELINE,
    ...(snapshot.session === "connected" ? EXPRESSIONS[snapshot.turn] : {}),
  };
}

export function getVoiceBehavior(snapshot: VoiceSnapshot): SignalBehavior {
  if (snapshot.session !== "connected") return "presence";
  switch (snapshot.turn) {
    case "user-speaking": return "listening";
    case "awaiting-reply":
    case "interrupted": return "attention";
    case "assistant-speaking": return "responding";
    case "settling": return "completion";
    default: return "presence";
  }
}

/**
 * Preset identity + bounded primary modulation from the shared intent adapter.
 * The engine retains phase, momentum, interpolation and reduced-motion handling.
 */
export function getVoiceOscillatorParameters(
  baseline: OscillatorParameters,
  intent: SignalRenderIntent,
): OscillatorParameters {
  const blend = (value: number, target: number) => value + (target - value) * 0.08;
  return {
    ...baseline,
    xAmplitude: blend(baseline.xAmplitude, intent.expansion),
    yAmplitude: blend(baseline.yAmplitude, intent.expansion * 0.8),
    symmetry: blend(baseline.symmetry, intent.symmetryBias),
    harmonic: blend(baseline.harmonic, intent.complexity),
  };
}
