import assert from "node:assert/strict";
import test from "node:test";

import {
  SIGNAL_ADAPTIVE_FIXTURE_IDS,
  SIGNAL_ADAPTIVE_FIXTURES,
} from "./signal-adaptive-fixtures.ts";
import {
  createSignalExpressionState,
  reduceAcceptedSignalExpressionEvent,
} from "./signal-expression.ts";
import {
  createSignalRuntimeState,
  reduceSignalRuntimeEvent,
} from "./signal-events.ts";
import {
  SIGNAL_PRIMARY_PATH_AUTHORITY,
  SIGNAL_RENDER_INTENT_KEYS,
  adaptSignalExpressionToRenderIntent,
} from "./signal-render-intent.ts";
import {
  EMPTY_SECONDARY_PATH_STATE,
  getSecondaryPathTrajectory,
  getSecondaryPathTarget,
  stepSecondaryPathState,
} from "./signal-secondary-path.ts";

function evaluateFixture(id) {
  const fixture = SIGNAL_ADAPTIVE_FIXTURES[id];
  let runtime = createSignalRuntimeState();
  let expression = createSignalExpressionState();

  for (const event of fixture.events) {
    const transition = reduceSignalRuntimeEvent(runtime, event);
    assert.equal(
      transition.accepted,
      true,
      `${id}:${event.type} was rejected as ${transition.reason}`,
    );
    runtime = transition.state;
    expression = reduceAcceptedSignalExpressionEvent(expression, event);
  }

  const intent = adaptSignalExpressionToRenderIntent(expression.targets);

  return {
    expression,
    fixture,
    intent,
    runtime,
    secondary: getSecondaryPathTarget(intent),
  };
}

function assertNormalizedIntent(intent) {
  assert.deepEqual(
    Object.keys(intent).sort(),
    [...SIGNAL_RENDER_INTENT_KEYS].sort(),
  );

  for (const key of SIGNAL_RENDER_INTENT_KEYS) {
    assert.ok(intent[key] >= 0 && intent[key] <= 1, key);
  }
}

test("all adaptive fixtures pass through the approved deterministic pipeline", () => {
  for (const id of SIGNAL_ADAPTIVE_FIXTURE_IDS) {
    const first = evaluateFixture(id);
    const second = evaluateFixture(id);

    assert.deepEqual(first, second);
    assertNormalizedIntent(first.intent);
    assert.ok(
      first.secondary.weight < SIGNAL_PRIMARY_PATH_AUTHORITY,
      `${id} exceeded primary authority`,
    );
  }
});

test("Baseline has no visible subordinate path", () => {
  const baseline = evaluateFixture("baseline");

  assert.deepEqual(baseline.secondary, EMPTY_SECONDARY_PATH_STATE);
});

test("Echo begins as a restrained path close to the primary", () => {
  const baseline = evaluateFixture("baseline");
  const echo = evaluateFixture("echo");

  assert.ok(echo.secondary.weight > baseline.secondary.weight);
  assert.ok(echo.secondary.separation > baseline.secondary.separation);
  assert.ok(echo.secondary.separation < echo.secondary.weight);
  assert.ok(echo.secondary.weight < SIGNAL_PRIMARY_PATH_AUTHORITY);
});

test("Diverging increases authority, separation, and independence", () => {
  const echo = evaluateFixture("echo");
  const diverging = evaluateFixture("diverging");

  assert.ok(diverging.secondary.weight > echo.secondary.weight);
  assert.ok(diverging.secondary.separation > echo.secondary.separation);
  assert.ok(diverging.secondary.coherence < echo.secondary.coherence);
  assert.ok(
    getSecondaryPathTrajectory(echo.secondary, diverging.secondary) > 0.5,
  );
});

test("Rejoining increases synchronization before dissolution", () => {
  const diverging = evaluateFixture("diverging");
  const rejoining = evaluateFixture("rejoining");

  assert.ok(rejoining.intent.convergence > diverging.intent.convergence);
  assert.ok(rejoining.secondary.weight < diverging.secondary.weight);
  assert.ok(rejoining.secondary.separation < diverging.secondary.separation);
  assert.ok(rejoining.secondary.coherence > diverging.secondary.coherence);
  assert.ok(
    getSecondaryPathTrajectory(diverging.secondary, rejoining.secondary) <
      0.5,
  );
});

test("Resolved dissolves subordinate expression", () => {
  const rejoining = evaluateFixture("rejoining");
  const resolved = evaluateFixture("resolved");

  assert.ok(resolved.intent.convergence > rejoining.intent.convergence);
  assert.equal(resolved.secondary.weight, 0);
  assert.equal(resolved.secondary.separation, 0);
});

test("divergence gains authority before reaching full separation", () => {
  const echoTarget = evaluateFixture("echo").secondary;
  const first = stepSecondaryPathState(
    EMPTY_SECONDARY_PATH_STATE,
    echoTarget,
    1 / 60,
    false,
  );

  assert.ok(first.weight > 0);
  assert.ok(first.separation > 0);
  assert.ok(first.weight / echoTarget.weight > first.separation / echoTarget.separation);
  assert.ok(first.coherence < EMPTY_SECONDARY_PATH_STATE.coherence);
});

test("rejoining synchronizes geometry before authority fades", () => {
  const diverging = evaluateFixture("diverging").secondary;
  const rejoining = evaluateFixture("rejoining").secondary;
  const first = stepSecondaryPathState(
    diverging,
    rejoining,
    1 / 60,
    false,
  );
  let settled = diverging;

  for (let frame = 0; frame < 300; frame += 1) {
    settled = stepSecondaryPathState(settled, rejoining, 1 / 60, false);
  }

  assert.ok(first.separation < diverging.separation);
  assert.ok(first.coherence > diverging.coherence);
  assert.equal(first.weight, diverging.weight);
  assert.ok(settled.weight < diverging.weight);
  assert.ok(settled.weight >= rejoining.weight);
  assert.ok(settled.separation >= rejoining.separation);
  assert.ok(settled.coherence <= rejoining.coherence);
});

test("resolved trajectory aligns first and dissolves deterministically", () => {
  const rejoining = evaluateFixture("rejoining").secondary;
  const resolvedTarget = evaluateFixture("resolved").secondary;
  const first = stepSecondaryPathState(rejoining, resolvedTarget, 1 / 60, false);
  const duplicate = stepSecondaryPathState(
    rejoining,
    resolvedTarget,
    1 / 60,
    false,
  );
  const reducedMotionStep = stepSecondaryPathState(
    rejoining,
    resolvedTarget,
    1 / 60,
    true,
  );

  assert.deepEqual(first, duplicate);
  assert.equal(first.weight, rejoining.weight);
  assert.ok(first.separation < rejoining.separation);
  assert.ok(first.coherence > rejoining.coherence);
  assert.ok(reducedMotionStep.separation < rejoining.separation);
  assert.ok(reducedMotionStep.separation > first.separation);

  for (const value of Object.values(first)) {
    assert.ok(value >= 0 && value <= 1);
  }
});
