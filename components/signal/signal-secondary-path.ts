import type { SignalRenderIntent } from "./signal-render-intent";

export const SECONDARY_PATH_VISIBILITY_FLOOR = 0.012;

export interface SignalSecondaryPathState {
  readonly weight: number;
  readonly separation: number;
  readonly coherence: number;
}

export const EMPTY_SECONDARY_PATH_STATE: SignalSecondaryPathState = {
  weight: 0,
  separation: 0,
  coherence: 1,
};

function clamp(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(1, Math.max(0, value));
}

export function getSecondaryPathTarget(
  intent: SignalRenderIntent | null,
): SignalSecondaryPathState {
  if (!intent) {
    return EMPTY_SECONDARY_PATH_STATE;
  }

  const weight = clamp(intent.secondaryPathWeight);
  const visibleWeight =
    weight <= SECONDARY_PATH_VISIBILITY_FLOOR ? 0 : weight;

  if (visibleWeight === 0) {
    return EMPTY_SECONDARY_PATH_STATE;
  }

  return {
    weight: visibleWeight,
    separation: Math.min(
      visibleWeight,
      clamp(intent.secondaryPathSeparation),
    ),
    coherence: clamp(intent.secondaryPathCoherence),
  };
}

/**
 * Normalized direction inferred from target history: 1 is divergence, 0 is
 * synchronization, and 0.5 is stationary or exactly balanced motion.
 */
export function getSecondaryPathTrajectory(
  current: SignalSecondaryPathState,
  target: SignalSecondaryPathState,
): number {
  const separationDelta = target.separation - current.separation;
  const independenceDelta = current.coherence - target.coherence;
  const outwardMotion =
    Math.max(0, separationDelta) + Math.max(0, independenceDelta);
  const inwardMotion =
    Math.max(0, -separationDelta) + Math.max(0, -independenceDelta);
  const totalMotion = outwardMotion + inwardMotion;

  if (totalMotion <= Number.EPSILON) {
    return 0.5;
  }

  return clamp(outwardMotion / totalMotion);
}

/** Event-target interpolation only; phase motion remains inside SignalEngine. */
export function stepSecondaryPathState(
  current: SignalSecondaryPathState,
  target: SignalSecondaryPathState,
  deltaSeconds: number,
  reducedMotion: boolean,
): SignalSecondaryPathState {
  const boundedDelta = Math.min(0.1, Math.max(0, deltaSeconds));
  const separationDelta = target.separation - current.separation;
  const coherenceDelta = target.coherence - current.coherence;
  const divergence = getSecondaryPathTrajectory(current, target);
  const synchronization = 1 - divergence;
  const targetWeight = Math.max(target.weight, Number.EPSILON);
  const authorityReadiness = clamp(current.weight / targetWeight);
  const divergenceReadiness =
    authorityReadiness * authorityReadiness * (3 - 2 * authorityReadiness);
  const divergenceResponse = reducedMotion
    ? 0.55 + divergenceReadiness * 0.25
    : 0.65 + divergenceReadiness * 1.35;
  const synchronizationResponse = reducedMotion ? 0.9 : 3.4;
  const geometryResponse =
    divergenceResponse * divergence +
    synchronizationResponse * synchronization;
  const geometryInterpolation =
    1 - Math.exp(-boundedDelta * geometryResponse);
  const alignmentGap = Math.max(
    Math.abs(separationDelta),
    Math.abs(coherenceDelta),
  );
  const alignmentReadiness = clamp(1 - alignmentGap / 0.018);
  const alignmentGate =
    divergence + synchronization * alignmentReadiness;
  const authorityResponse = reducedMotion
    ? 0.65
    : 1.8 - divergence * 0.45;
  const authorityInterpolation =
    1 - Math.exp(-boundedDelta * authorityResponse * alignmentGate);

  return {
    weight: clamp(
      current.weight +
        (target.weight - current.weight) * authorityInterpolation,
    ),
    separation: clamp(
      current.separation +
        (target.separation - current.separation) * geometryInterpolation,
    ),
    coherence: clamp(
      current.coherence +
        (target.coherence - current.coherence) * geometryInterpolation,
    ),
  };
}
