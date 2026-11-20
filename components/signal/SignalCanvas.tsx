"use client";

import { useEffect, useRef, useState } from "react";

import { SignalEngine } from "@/components/signal/signal-engine";
import { useSignalPalette } from "@/components/signal/SignalAppearance";
import { SIGNAL_PRESETS } from "@/components/signal/signal-presets";
import type { SignalRenderIntent } from "@/components/signal/signal-render-intent";
import type {
  AttractorIntent,
  OscillatorParameters,
  SignalBehavior,
} from "@/components/signal/signal-types";

interface SignalCanvasProps {
  attractorIntent?: AttractorIntent | null;
  behavior: SignalBehavior;
  className?: string;
  oscillatorParameters?: OscillatorParameters | null;
  renderIntent?: SignalRenderIntent | null;
  settled?: boolean;
}

export function SignalCanvas({
  attractorIntent = null,
  behavior,
  className = "signal-canvas",
  oscillatorParameters = null,
  renderIntent = null,
  settled = false,
}: SignalCanvasProps) {
  const palette = useSignalPalette();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SignalEngine | null>(null);
  const initialBehaviorRef = useRef(behavior);
  const [canvasUnavailable, setCanvasUnavailable] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    // Canvas may exist in the DOM while the browser cannot create a 2D context.
    // Defer the fallback update to keep setup and Strict Mode cleanup symmetric.
    let context: CanvasRenderingContext2D | null = null;
    try {
      context = canvas.getContext("2d", { alpha: false });
    } catch {
      // Privacy settings or unavailable graphics resources can reject access.
    }
    if (!context) {
      const fallbackTimer = window.setTimeout(() => setCanvasUnavailable(true), 0);
      return () => window.clearTimeout(fallbackTimer);
    }

    const engine = new SignalEngine(canvas, initialBehaviorRef.current);
    const reducedMotionQuery = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    const finePointerQuery = window.matchMedia(
      "(hover: hover) and (pointer: fine)",
    );

    engineRef.current = engine;
    engine.setReducedMotion(reducedMotionQuery.matches);

    const resizeObserver = new ResizeObserver(() => engine.resize());
    const handleReducedMotion = (event: MediaQueryListEvent) => {
      engine.setReducedMotion(event.matches);
    };
    const handlePointerMove = (event: PointerEvent) => {
      if (!finePointerQuery.matches) {
        return;
      }

      const bounds = canvas.getBoundingClientRect();
      engine.setPointer({
        x: ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        y: ((event.clientY - bounds.top) / bounds.height) * 2 - 1,
        active: true,
      });
    };
    const handlePointerLeave = () => {
      engine.setPointer({ x: 0, y: 0, active: false });
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        engine.stop();
      } else {
        engine.start();
      }
    };

    resizeObserver.observe(canvas);
    reducedMotionQuery.addEventListener("change", handleReducedMotion);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerleave", handlePointerLeave);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    engine.resize();
    if (!document.hidden) {
      engine.start();
    }

    return () => {
      engine.stop();
      resizeObserver.disconnect();
      reducedMotionQuery.removeEventListener("change", handleReducedMotion);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerleave", handlePointerLeave);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setPalette(palette);
  }, [palette]);

  useEffect(() => {
    engineRef.current?.setBehavior(behavior, settled);
  }, [behavior, settled]);

  useEffect(() => {
    engineRef.current?.setAttractorIntent(attractorIntent);
  }, [attractorIntent]);

  useEffect(() => {
    engineRef.current?.setOscillatorParameters(oscillatorParameters);
  }, [oscillatorParameters]);

  useEffect(() => {
    engineRef.current?.setRenderIntent(renderIntent);
  }, [renderIntent]);

  if (canvasUnavailable) {
    return (
      <div className={`${className} canvas-fallback`} role="img" aria-label={`${SIGNAL_PRESETS[behavior].label} signal`}>
        <span>SIGNAL</span>
        <span>{SIGNAL_PRESETS[behavior].label}</span>
        <p>Motion is unavailable in this browser. The conversation controls remain usable.</p>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className={className}
      role="img"
      aria-label={`${SIGNAL_PRESETS[behavior].label} signal: ${SIGNAL_PRESETS[behavior].description}`}
    >
      An animated signal visualization. The active behavior is{" "}
      {SIGNAL_PRESETS[behavior].label}.
    </canvas>
  );
}
