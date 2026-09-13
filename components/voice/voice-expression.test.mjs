import assert from "node:assert/strict";
import test from "node:test";
import { getVoiceBehavior, getVoiceExpression, getVoiceOscillatorParameters } from "./voice-expression.ts";
import { adaptSignalExpressionToRenderIntent } from "../signal/signal-render-intent.ts";
import { SIGNAL_PRESETS } from "../signal/signal-presets.ts";

test("observable voice geometry uses quiet waiting and audible responding, with no reasoning claim", () => {
  const cases = {
    listening: "presence", "user-speaking": "listening", "awaiting-reply": "attention",
    "assistant-speaking": "responding", interrupted: "attention", settling: "completion",
  };
  for (const [turn, expected] of Object.entries(cases)) {
    const snapshot = { session: "connected", turn };
    assert.equal(getVoiceBehavior(snapshot), expected);
    const expression = getVoiceExpression(snapshot);
    assert.equal(expression.branching, 0);
    for (const value of Object.values(expression)) assert.ok(value >= 0 && value <= 1);
    assert.deepEqual(getVoiceExpression(snapshot), expression);
    const intent = adaptSignalExpressionToRenderIntent(expression);
    const baseline = SIGNAL_PRESETS[expected].oscillator;
    const motion = getVoiceOscillatorParameters(baseline, intent);
    assert.equal(motion.xFrequency, baseline.xFrequency);
    assert.equal(motion.yFrequency, baseline.yFrequency);
    assert.equal(motion.phaseOffset, baseline.phaseOffset);
    assert.equal(motion.frequencyRatio, baseline.frequencyRatio);
    for (const key of ["xAmplitude", "yAmplitude", "symmetry", "harmonic"]) {
      assert.ok(Math.abs(motion[key] - baseline[key]) <= 0.08);
    }
  }
  const waiting = getVoiceExpression({ session: "connected", turn: "awaiting-reply" });
  const speaking = getVoiceExpression({ session: "connected", turn: "assistant-speaking" });
  assert.ok(waiting.complexity < speaking.complexity);
  assert.ok(speaking.coherence > waiting.coherence);
});

test("disconnect, startup and errors always recover the same quiet expression", () => {
  const baseline = getVoiceExpression({ session: "connected", turn: "listening" });
  for (const session of ["connecting", "disconnected", "error", "stopping"]) {
    for (const turn of ["user-speaking", "awaiting-reply", "assistant-speaking", "settling"]) {
      assert.deepEqual(getVoiceExpression({ session, turn }), baseline);
      assert.equal(getVoiceBehavior({ session, turn }), "presence");
    }
  }
});
