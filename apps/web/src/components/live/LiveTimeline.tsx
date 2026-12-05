"use client";

import type { LiveEvent } from "@app/shared";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";
import { nest, useNow } from "@/lib/live";
import { LiveItem } from "./LiveItem";

gsap.registerPlugin(useGSAP);

const still = () =>
  typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The story as a vertical timeline. Steps that arrive while you watch rise in, and the dot of
 * each pops and glows once; the ones already there when it opens settle in quickly, top down.
 * Reduced motion: everything just appears.
 */
export function LiveTimeline({ events }: { events: LiveEvent[] }) {
  const list = useRef<HTMLUListElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const counting = events.some((e) => e.endsAt && e.state === "now");
  const now = useNow(counting);
  const { top, kids } = nest(events);

  useGSAP(
    () => {
      const known = seen.current;
      seen.current = new Set(events.map((e) => e.id));
      if (still() || !list.current) return;
      const rows = Array.from(list.current.querySelectorAll<HTMLElement>("[data-live-id]"));
      const added = rows.filter((r) => !known?.has(r.dataset.liveId ?? ""));
      if (!added.length) return;
      const first = !known || known.size === 0; // the replay when the panel opens
      gsap.from(added, {
        y: first ? 10 : 22,
        opacity: 0,
        duration: first ? 0.32 : 0.55,
        ease: "power3.out",
        stagger: first ? { each: 0.035, from: "start" } : 0.12,
        clearProps: "transform,opacity",
      });
      gsap.from(
        added.flatMap((r) => Array.from(r.querySelectorAll("[data-node]")).slice(0, 1)),
        {
          scale: 0.4,
          duration: 0.5,
          ease: "back.out(2.2)",
          stagger: first ? 0.035 : 0.12,
          clearProps: "transform",
        },
      );
      gsap.from(
        added.flatMap((r) => Array.from(r.querySelectorAll("[data-rail]")).slice(0, 1)),
        {
          scaleY: 0,
          transformOrigin: "top",
          duration: 0.5,
          ease: "power2.out",
          stagger: first ? 0.035 : 0.12,
          clearProps: "transform",
        },
      );
    },
    { scope: list, dependencies: [events.map((e) => e.id).join("|")] },
  );

  return (
    <ul ref={list} className="flex flex-col" aria-live="polite" aria-label="What is happening">
      {top.map((e, i) => (
        <LiveItem key={e.id} e={e} now={now} kids={kids.get(e.id)} last={i === top.length - 1} />
      ))}
    </ul>
  );
}
