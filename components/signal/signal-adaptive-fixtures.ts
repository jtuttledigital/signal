import type { SignalRuntimeEvent } from "./signal-events";
import type { SignalBehavior } from "./signal-types";

export type SignalAdaptiveFixtureId =
  | "baseline"
  | "echo"
  | "diverging"
  | "rejoining"
  | "resolved";

export interface SignalAdaptiveFixture {
  readonly id: SignalAdaptiveFixtureId;
  readonly label: string;
  readonly description: string;
  readonly behavior: SignalBehavior;
  readonly events: readonly SignalRuntimeEvent[];
}

const ACTIVE_WORK_EVENTS = [
  { type: "focus", timestamp: 1 },
  {
    type: "input-start",
    timestamp: 2,
    inputLength: 96,
    inputDelta: 96,
  },
  {
    type: "input-pause",
    timestamp: 3,
    inputLength: 96,
    pauseDurationMs: 720,
  },
  { type: "submit", timestamp: 4, runId: 1, inputLength: 96 },
  { type: "processing-start", timestamp: 5, runId: 1 },
] as const satisfies readonly SignalRuntimeEvent[];

const ECHO_EVENTS = [
  ...ACTIVE_WORK_EVENTS,
  {
    type: "tool-start",
    timestamp: 6,
    runId: 1,
    activityId: "parallel-branch",
    toolName: "Supporting work",
    semantic: {
      complexity: { value: 0.5, source: "observed" },
      branching: { value: 0.34, source: "observed" },
      convergence: { value: 0.34, source: "derived" },
    },
  },
] as const satisfies readonly SignalRuntimeEvent[];

const DIVERGING_EVENTS = [
  ...ACTIVE_WORK_EVENTS,
  {
    type: "tool-start",
    timestamp: 6,
    runId: 1,
    activityId: "parallel-branch",
    toolName: "Supporting work",
    semantic: {
      complexity: { value: 0.82, source: "observed" },
      branching: { value: 0.78, source: "observed" },
      convergence: { value: 0.16, source: "derived" },
    },
  },
] as const satisfies readonly SignalRuntimeEvent[];

const REJOINING_EVENTS = [
  ...DIVERGING_EVENTS,
  {
    type: "tool-progress",
    timestamp: 7,
    runId: 1,
    activityId: "parallel-branch",
    progress: 0.78,
    semantic: {
      complexity: { value: 0.62, source: "observed" },
      branching: { value: 0.42, source: "observed" },
      convergence: { value: 0.7, source: "observed" },
    },
  },
] as const satisfies readonly SignalRuntimeEvent[];

const RESOLVED_EVENTS = [
  ...REJOINING_EVENTS,
  {
    type: "tool-complete",
    timestamp: 8,
    runId: 1,
    activityId: "parallel-branch",
    elapsedMs: 2_600,
    outcome: "success",
    semantic: {
      complexity: { value: 0.24, source: "observed" },
      branching: { value: 0.03, source: "observed" },
      convergence: { value: 0.96, source: "observed" },
    },
  },
  { type: "stream-start", timestamp: 9, runId: 1, elapsedMs: 2_600 },
  {
    type: "stream-update",
    timestamp: 10,
    runId: 1,
    characterDelta: 24,
    elapsedMs: 120,
    streamRate: 120,
  },
  {
    type: "stream-complete",
    timestamp: 11,
    runId: 1,
    elapsedMs: 240,
    semantic: {
      complexity: { value: 0.16, source: "observed" },
      branching: { value: 0.01, source: "observed" },
      convergence: { value: 1, source: "observed" },
    },
  },
] as const satisfies readonly SignalRuntimeEvent[];

export const SIGNAL_ADAPTIVE_FIXTURE_IDS = [
  "baseline",
  "echo",
  "diverging",
  "rejoining",
  "resolved",
] as const satisfies readonly SignalAdaptiveFixtureId[];

export const SIGNAL_ADAPTIVE_FIXTURES = {
  baseline: {
    id: "baseline",
    label: "Baseline",
    description: "Presence-like expression with one primary path.",
    behavior: "presence",
    events: [{ type: "presence", timestamp: 1 }],
  },
  echo: {
    id: "echo",
    label: "Echo",
    description: "A faint related harmonic begins close to the primary.",
    behavior: "reasoning",
    events: ECHO_EVENTS,
  },
  diverging: {
    id: "diverging",
    label: "Diverging",
    description: "Parallel work gains authority and structural independence.",
    behavior: "reasoning",
    events: DIVERGING_EVENTS,
  },
  rejoining: {
    id: "rejoining",
    label: "Rejoining",
    description: "The related paths synchronize before authority fades.",
    behavior: "reasoning",
    events: REJOINING_EVENTS,
  },
  resolved: {
    id: "resolved",
    label: "Resolved",
    description: "Supporting work rejoins the dominant resolved expression.",
    behavior: "completion",
    events: RESOLVED_EVENTS,
  },
} as const satisfies Record<SignalAdaptiveFixtureId, SignalAdaptiveFixture>;
