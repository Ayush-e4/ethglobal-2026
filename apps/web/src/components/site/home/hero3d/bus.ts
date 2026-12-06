/**
 * What the hero's box tells the paper scene, without either knowing about the other: the box
 * says what's happening (focus, typing, a starter hovered), and the scene, if it's running,
 * reacts. Nothing listens when the scene isn't there, and nothing breaks.
 */

export type StallTone = "lavender" | "mint" | "sky" | "butter";

export type HeroSignal =
  | { kind: "focus" }
  | { kind: "blur" }
  | { kind: "type"; text: string }
  | { kind: "hover"; tone: StallTone; label: string }
  | { kind: "leave" };

const EVENT = "shikigami:hero";

/** Tell the scene something happened in the box. */
export function heroSignal(signal: HeroSignal) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<HeroSignal>(EVENT, { detail: signal }));
}

/** Listen to the box; returns the way to stop listening. */
export function onHeroSignal(fn: (signal: HeroSignal) => void) {
  const handler = (e: Event) => fn((e as CustomEvent<HeroSignal>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
