/**
 * Whether the hero should try its paper scene at all, from things we can know before loading a
 * byte of it. Anything doubtful keeps the hero's video (or its still), exactly as before.
 * `?hero=gl` / `?hero=video` force one or the other (for checking either on any machine).
 */

type Nav = Navigator & {
  connection?: { saveData?: boolean; effectiveType?: string };
  deviceMemory?: number;
};

export type HeroMode = "gl" | "video" | "still";

export function heroOverride(search: string): HeroMode | null {
  const v = new URLSearchParams(search).get("hero");
  return v === "gl" || v === "video" || v === "still" ? v : null;
}

/** The plan before trying: "still" when motion isn't welcome, "video" on a modest device. */
export function heroPlan(win: Window): HeroMode {
  const forced = heroOverride(win.location.search);
  if (forced) return forced;
  if (win.matchMedia("(prefers-reduced-motion: reduce)").matches) return "still";
  const nav = win.navigator as Nav;
  if (nav.connection?.saveData) return "still";
  if (/(^|-)2g$/.test(nav.connection?.effectiveType ?? "")) return "video";
  if ((nav.deviceMemory ?? 8) < 4 || (nav.hardwareConcurrency ?? 8) < 4) return "video";
  if (!("WebGL2RenderingContext" in win)) return "video";
  return "gl";
}

/**
 * Frame times from the first moments of the scene: is this machine keeping up? Ignores the very
 * first frames (shader compiles), then wants most frames under ~30 ms (better than ~33 fps).
 */
export function keepsUp(frameMs: number[]): boolean {
  const settled = frameMs.slice(8).sort((a, b) => a - b);
  if (settled.length < 12) return true;
  const p75 = settled[Math.floor(settled.length * 0.75)] ?? 0;
  return p75 < 30;
}
