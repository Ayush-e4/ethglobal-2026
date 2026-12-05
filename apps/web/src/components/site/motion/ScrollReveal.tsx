"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef } from "react";

gsap.registerPlugin(useGSAP, ScrollTrigger);

/**
 * The home page's scroll motion, set by markers on anything inside it:
 * - `data-reveal`: rises and fades in the first time it's seen; neighbours one after another.
 * - `data-arrive`: inside `[data-bids]`, the request then each bid lands in turn, like bids coming in.
 * - `data-tick`: inside `[data-feed-list]`, feed lines tick in from above, one by one.
 * Without motion, or before JavaScript runs, everything is simply there.
 */
export function ScrollReveal({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const q = gsap.utils.selector(root);

        const reveal = q("[data-reveal]");
        gsap.set(reveal, { opacity: 0, y: 32 });
        ScrollTrigger.batch(reveal, {
          start: "top 90%",
          once: true,
          onEnter: (batch) =>
            gsap.to(batch, {
              opacity: 1,
              y: 0,
              duration: 0.7,
              ease: "power3.out",
              stagger: 0.08,
              clearProps: "transform,opacity",
            }),
        });

        for (const group of q("[data-bids]")) {
          const cards = group.querySelectorAll("[data-arrive]");
          gsap.set(cards, { opacity: 0, y: 28, scale: 0.97 });
          ScrollTrigger.create({
            trigger: group,
            start: "top 75%",
            once: true,
            onEnter: () =>
              gsap.to(cards, {
                opacity: 1,
                y: 0,
                scale: 1,
                duration: 0.55,
                ease: "back.out(1.4)",
                stagger: 0.45,
                clearProps: "transform,opacity",
              }),
          });
        }

        for (const list of q("[data-feed-list]")) {
          const lines = list.querySelectorAll("[data-tick]");
          gsap.set(lines, { opacity: 0, y: -14 });
          ScrollTrigger.create({
            trigger: list,
            start: "top 80%",
            once: true,
            onEnter: () =>
              gsap.to(lines, {
                opacity: 1,
                y: 0,
                duration: 0.45,
                ease: "power2.out",
                stagger: 0.18,
                clearProps: "transform,opacity",
              }),
          });
        }
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  return <div ref={root}>{children}</div>;
}
