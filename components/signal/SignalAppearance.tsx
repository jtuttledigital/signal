"use client";

import { createContext, useContext, useId, useSyncExternalStore } from "react";
import type { CSSProperties, ReactNode } from "react";
import { SIGNAL_PALETTES, type SignalAccent } from "./signal-palettes";

const STORAGE_KEY = "signal-accent";
const listeners = new Set<() => void>();
let accent: SignalAccent = "teal";

function readPreference() {
  try {
    accent = localStorage.getItem(STORAGE_KEY) === "red" ? "red" : "teal";
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) readPreference();
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      readPreference();
      notify();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function selectAccent(next: SignalAccent) {
  accent = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The toggle still works for this visit if persistence is blocked.
  }
  notify();
}

const getSnapshot = () => accent;
const getServerSnapshot = (): SignalAccent => "teal";
const AccentContext = createContext<SignalAccent>("teal");

export function SignalAppearance({ children }: { children: ReactNode }) {
  const selected = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const { rgb } = SIGNAL_PALETTES[selected];
  const style = {
    "--signal": `rgb(${rgb})`,
    "--signal-rgb": rgb,
  } as CSSProperties;

  return (
    <AccentContext.Provider value={selected}>
      <div style={style} data-signal-accent={selected}>
        {children}
      </div>
    </AccentContext.Provider>
  );
}

export function useSignalPalette() {
  return SIGNAL_PALETTES[useContext(AccentContext)];
}

export function SignalColorToggle() {
  const selected = useContext(AccentContext);
  const name = useId();

  return (
    <fieldset className="signal-color-toggle">
      <legend className="sr-only">Signal color</legend>
      {(["teal", "red"] as const).map((option) => (
        <label key={option}>
          <input
            className="sr-only"
            type="radio"
            name={name}
            value={option}
            checked={selected === option}
            onChange={() => selectAccent(option)}
          />
          <span>
            <span className="signal-color-toggle__check" aria-hidden="true">✓</span>
            {SIGNAL_PALETTES[option].label}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
