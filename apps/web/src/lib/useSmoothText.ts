"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { revealCut, revealStep } from "./smooth";

const REDUCE = "(prefers-reduced-motion: reduce)";
const subscribe = (fn: () => void) => {
  const m = window.matchMedia(REDUCE);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
};

/** True for people who asked their device for less motion (kept up to date). */
export function useReducedMotion() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(REDUCE).matches,
    () => false,
  );
}

/**
 * A streaming reply's text as it should show this frame: it glides in at an even pace, catching
 * up with what has arrived (so chunks never jump in), and never stops mid-word just before the
 * next one lands. Finished text, and anyone who prefers less motion, gets it whole.
 */
export function useSmoothText(text: string, streaming: boolean): string {
  const still = useReducedMotion();
  const target = useRef(text);
  target.current = text;
  const shown = useRef(streaming ? 0 : text.length);
  const [, setFrame] = useState(0);

  useEffect(() => {
    if (!streaming || still) {
      shown.current = target.current.length;
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      const next = revealStep(shown.current, target.current.length, t - last);
      last = t;
      if (next !== shown.current) {
        shown.current = next;
        setFrame((f) => f + 1);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [streaming, still]);

  if (!streaming || still) return text;
  return revealCut(text, Math.min(shown.current, text.length));
}
