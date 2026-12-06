"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

/** How much the item under the pointer grows, and how far (px) the swell reaches either side. */
const MAX = 1.18;
const REACH = 150;
/** A soft spring (per second): pulls to the target, damping keeps it from wobbling much. */
const STIFF = 260;
const DAMP = 22;

/** A cosine bell: 1 right under the pointer, easing to 0 at REACH. */
const swell = (d: number) => (d >= REACH ? 0 : (Math.cos((Math.PI * d) / REACH) + 1) / 2);

/**
 * The header's links, with the macOS dock's magnification: the link under the mouse swells the
 * most, its neighbours a little, and all spring back when the pointer leaves. Only `transform`
 * changes, so the links' boxes never move (their padding leaves room for the swell). Mouse only:
 * touch, keyboard focus (a plain ring) and reduced motion get the links as they are.
 */
export function DockNav({ nav }: { nav: { href: string; label: string }[] }) {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const items = [...el.querySelectorAll<HTMLElement>("[data-dock]")];
    const springs = items.map(() => ({ x: 1, v: 0, to: 1 }));
    let raf = 0;
    let last = 0;

    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      let moving = false;
      springs.forEach((s, i) => {
        s.v += (STIFF * (s.to - s.x) - DAMP * s.v) * dt;
        s.x += s.v * dt;
        if (Math.abs(s.to - s.x) < 0.0005 && Math.abs(s.v) < 0.001) {
          s.x = s.to;
          s.v = 0;
        } else moving = true;
        const item = items[i];
        if (item) item.style.transform = s.x === 1 ? "" : `scale(${s.x.toFixed(4)})`;
      });
      raf = moving ? requestAnimationFrame(step) : 0;
    };
    const kick = () => {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(step);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      // Centres from the untransformed layout (the nav is the links' offset parent), so the
      // swell never chases itself.
      const left = el.getBoundingClientRect().left;
      items.forEach((item, i) => {
        const c = left + item.offsetLeft + item.offsetWidth / 2;
        const s = springs[i];
        if (s) s.to = 1 + (MAX - 1) * swell(Math.abs(e.clientX - c));
      });
      kick();
    };
    const onLeave = () => {
      for (const s of springs) s.to = 1;
      kick();
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(raf);
      for (const item of items) item.style.transform = "";
    };
  }, []);

  const cls =
    "flex min-h-11 origin-center items-center rounded-full px-4 text-[15px] xl:px-5 font-semibold whitespace-nowrap text-ink-3 will-change-transform hover:bg-side hover:text-ink focus-visible:bg-side focus-visible:text-ink";
  return (
    <nav ref={root} aria-label="Main" className="relative hidden items-center lg:flex">
      {nav.map((n) =>
        n.href.startsWith("#") ? (
          <a key={n.href} href={n.href} data-dock className={cls}>
            {n.label}
          </a>
        ) : (
          <Link key={n.href} href={n.href} data-dock className={cls}>
            {n.label}
          </Link>
        ),
      )}
    </nav>
  );
}
