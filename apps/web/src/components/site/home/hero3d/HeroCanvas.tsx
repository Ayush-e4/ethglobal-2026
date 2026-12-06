"use client";

import { useEffect, useRef } from "react";
import type { HeroScene } from "./engine";
import { heroOverride, heroPlan } from "./gate";
import { setHeroMode } from "./mode";

type Idle = (cb: () => void, o?: { timeout: number }) => number;

/**
 * The hero's paper scene, layered behind the words. It loads only after the page has painted
 * and the browser is idle, and only where it will run well; until it's ready (and wherever it
 * isn't), the hero shows its video or still exactly as before. Purely decorative: hidden from
 * screen readers, never in the way of a click.
 */
export function HeroCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const section = canvas?.closest("section");
    const spot = section?.querySelector<HTMLElement>("[data-hero-spot]");
    if (!canvas || !section || !spot) return;
    const plan = heroPlan(window);
    if (plan !== "gl") {
      setHeroMode(plan);
      return;
    }
    setHeroMode("pending");
    let scene: HeroScene | null = null;
    let cancelled = false;
    const fail = () => {
      scene?.dispose();
      scene = null;
      if (!cancelled) setHeroMode("video");
    };
    const go = async () => {
      try {
        const { startHeroScene } = await import("./engine");
        if (cancelled) return;
        const force = heroOverride(window.location.search) === "gl";
        const s = await startHeroScene({ canvas, section, spot, force, onLost: fail });
        if (cancelled) return s.dispose();
        scene = s;
        if (!s.ok) return fail();
        s.reveal();
        setHeroMode("gl");
      } catch {
        fail();
      }
    };
    const w = window as Window & {
      requestIdleCallback?: Idle;
      cancelIdleCallback?: (h: number) => void;
    };
    const handle = w.requestIdleCallback
      ? w.requestIdleCallback(() => void go(), { timeout: 1500 })
      : window.setTimeout(() => void go(), 300);
    return () => {
      cancelled = true;
      if (w.cancelIdleCallback) w.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
      scene?.dispose();
      scene = null;
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden
      tabIndex={-1}
      className="pointer-events-none absolute top-0 left-0 size-0 opacity-0"
    />
  );
}
