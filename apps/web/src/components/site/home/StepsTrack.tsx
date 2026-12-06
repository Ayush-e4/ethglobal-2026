"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef } from "react";

gsap.registerPlugin(useGSAP, ScrollTrigger);

export interface Step {
  title: string;
  text: string;
  bg: string;
}

/** A card's node on the track, relative to the list (the cards are positioned, the list too). */
const nodeAt = (node: HTMLElement) => {
  const card = node.parentElement as HTMLElement;
  return {
    x: card.offsetLeft + node.offsetLeft + node.offsetWidth / 2,
    y: card.offsetTop + node.offsetTop + node.offsetHeight / 2,
  };
};

/**
 * The money's four steps, joined by a thin line with a violet bead that travels 1 → 2 → 3 → 4
 * as the section scrolls by (scrubbed, eased between stops, a short rest at each); a card lights
 * up (lifts, its number fills) as the bead reaches it. At the end the bead breathes gently.
 * Without motion (or JavaScript) the line is simply there and every card is lit.
 */
export function StepsTrack({ steps }: { steps: Step[] }) {
  const root = useRef<HTMLOListElement>(null);

  useGSAP(
    () => {
      const list = root.current;
      if (!list) return;
      const cards = [...list.querySelectorAll<HTMLElement>("[data-step]")];
      const nodes = cards.map((c) => c.querySelector<HTMLElement>("[data-node]") as HTMLElement);
      const base = list.querySelector<HTMLElement>("[data-line]");
      const fill = list.querySelector<HTMLElement>("[data-fill]");
      const bead = list.querySelector<HTMLElement>("[data-bead]");
      if (!base || !fill || !bead || nodes.some((n) => !n)) return;
      let pts: { x: number; y: number }[] = [];
      let across = true;
      const state = { p: steps.length - 1 };

      const place = () => {
        const p = state.p;
        const i = Math.min(Math.floor(p), pts.length - 2);
        const a = pts[i];
        const b = pts[i + 1];
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (!a || !b || !first || !last) return;
        const f = p - i;
        const x = a.x + (b.x - a.x) * f;
        const y = a.y + (b.y - a.y) * f;
        bead.style.transform = `translate(${x}px, ${y}px)`;
        const span = across ? last.x - first.x : last.y - first.y;
        const done = across ? x - first.x : y - first.y;
        fill.style.transform = across
          ? `scaleX(${span ? done / span : 1})`
          : `scaleY(${span ? done / span : 1})`;
        cards.forEach((c, k) => {
          c.toggleAttribute("data-off", k > p + 0.02);
        });
        bead.toggleAttribute("data-rest", p >= pts.length - 1.001);
      };

      const measure = () => {
        pts = nodes.map(nodeAt);
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (!first || !last) return;
        across = Math.abs(last.x - first.x) > Math.abs(last.y - first.y);
        for (const el of [base, fill]) {
          Object.assign(el.style, {
            left: `${first.x - (across ? 0 : 1)}px`,
            top: `${first.y - (across ? 1 : 0)}px`,
            width: across ? `${last.x - first.x}px` : "2px",
            height: across ? "2px" : `${last.y - first.y}px`,
          });
        }
        fill.style.transformOrigin = across ? "left center" : "center top";
        base.style.opacity = "1";
        fill.style.opacity = "1";
        place();
      };
      measure();
      const ro = new ResizeObserver(() => measure());
      ro.observe(list);

      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        state.p = 0;
        bead.style.opacity = "1";
        place();
        // Travel to each card in turn, easing in and out, with a short rest at every stop.
        const tl = gsap.timeline({ defaults: { ease: "power2.inOut" }, onUpdate: place });
        tl.to({}, { duration: 0.3 });
        for (let k = 1; k < steps.length; k++)
          tl.to(state, { p: k, duration: 1 }).to({}, { duration: 0.35 });
        ScrollTrigger.create({
          trigger: list,
          start: "top 78%",
          end: "bottom 45%",
          scrub: 0.9,
          animation: tl,
        });
        return () => {
          tl.kill();
          state.p = steps.length - 1;
          bead.style.opacity = "0";
          place();
        };
      });
      return () => {
        ro.disconnect();
        mm.revert();
      };
    },
    { scope: root },
  );

  return (
    <ol
      ref={root}
      className="relative m-0 flex list-none flex-col gap-5 p-0 pl-10 lg:grid lg:grid-cols-4 lg:pt-11 lg:pl-0"
    >
      <span aria-hidden data-line className="absolute rounded-full bg-line-2 opacity-0" />
      <span aria-hidden data-fill className="absolute rounded-full bg-violet opacity-0" />
      <span
        aria-hidden
        data-bead
        className="steps-bead pointer-events-none absolute top-0 left-0 z-10 -mt-[7px] -ml-[7px] size-3.5 rounded-full bg-violet opacity-0"
      />
      {steps.map((s, i) => (
        <li
          key={s.title}
          data-step
          data-reveal
          className={`group relative flex -translate-y-1.5 flex-col gap-3 rounded-[28px] p-[26px] shadow-[0_18px_36px_-24px_rgba(26,20,51,0.45)] transition-[translate,box-shadow] duration-500 ease-out data-off:translate-y-0 data-off:shadow-none md:min-h-[220px] ${s.bg}`}
        >
          <span
            aria-hidden
            data-node
            className="absolute top-[42px] -left-[31px] size-3 translate-y-1.5 rounded-full border-2 border-violet bg-violet transition-[translate,background-color,border-color] duration-500 ease-out group-data-off:translate-y-0 group-data-off:border-line-2 group-data-off:bg-ground lg:-top-[29px] lg:left-1/2 lg:-ml-1.5"
          />
          <span
            aria-hidden
            className="font-display text-[44px] leading-none font-extrabold transition-colors duration-500 group-data-off:text-transparent group-data-off:[-webkit-text-stroke:1.5px_var(--color-ink)]"
          >
            {i + 1}
          </span>
          <span className="font-display text-[22px] font-bold">{s.title}</span>
          <span className="text-[15px] leading-normal text-ink-3">{s.text}</span>
        </li>
      ))}
    </ol>
  );
}
