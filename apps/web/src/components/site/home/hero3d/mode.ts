import { useSyncExternalStore } from "react";

/**
 * Which picture the hero shows, shared between the paper scene and the video behind it:
 * "pending" while the scene is getting ready (the still shows), "gl" once it's running (the
 * still fades away), "video" if the scene can't run (the loop plays, as before), "still" when
 * motion isn't welcome at all.
 */
export type HeroMode = "pending" | "gl" | "video" | "still";

let mode: HeroMode = "pending";
const subscribers = new Set<() => void>();

export function setHeroMode(next: HeroMode) {
  if (next === mode) return;
  mode = next;
  for (const fn of subscribers) fn();
}

function subscribe(fn: () => void) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

export function useHeroMode(): HeroMode {
  return useSyncExternalStore(
    subscribe,
    () => mode,
    () => "pending",
  );
}
