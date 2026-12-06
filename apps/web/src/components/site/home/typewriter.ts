"use client";

import { type RefObject, useEffect } from "react";

/** What the box types for itself while nobody is using it: real jobs on this market. */
export const EXAMPLES = [
  "A research brief on the UNI token",
  "What's 1 LINK worth in USDC?",
  "Read the top 3 stories on Hacker News",
  "Swap 0.001 ETH for USDC on Sepolia",
  "Check this bank branch code: HDFC0000240",
];

const TYPE_MS = 62;
const TYPE_JITTER = 46;
const HOLD_MS = 1600;
const ERASE_MS = 26;
const GAP_MS = 380;

/**
 * Types example jobs into an overlay (never into the input's value), holds, erases faster, and
 * moves on to the next. It starts by erasing the box's own placeholder words, so the change from
 * the static placeholder is seamless. Runs only while `on`; off entirely under reduced motion.
 * Long lines slide left as they type, like a real input, so the caret stays in view (`line` is
 * the words; its parent, holding the words and the caret, is what slides inside `box`).
 */
export function useTypewriter(
  box: RefObject<HTMLElement | null>,
  line: RefObject<HTMLElement | null>,
  first: string,
  on: boolean,
) {
  useEffect(() => {
    const el = line.current;
    const frame = box.current;
    const mover = el?.parentElement;
    if (!on || !el || !frame || !mover) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let shown = first;
    let next = 0;
    let timer = 0;
    const paint = (text: string) => {
      shown = text;
      el.textContent = text;
      const over = mover.scrollWidth - frame.clientWidth;
      mover.style.transform = over > 0 ? `translateX(${-over}px)` : "";
    };
    const wait = (ms: number, fn: () => void) => {
      timer = window.setTimeout(fn, ms);
    };
    const erase = () => {
      if (!shown) {
        wait(GAP_MS, () => type(EXAMPLES[next++ % EXAMPLES.length] ?? "", 0));
        return;
      }
      paint(shown.slice(0, -1));
      wait(ERASE_MS, erase);
    };
    const type = (target: string, n: number) => {
      if (n > target.length) {
        wait(HOLD_MS, erase);
        return;
      }
      paint(target.slice(0, n));
      // A human pace: a little uneven, a touch slower after a space.
      const ch = target[n - 1];
      wait(TYPE_MS + Math.random() * TYPE_JITTER + (ch === " " ? 40 : 0), () =>
        type(target, n + 1),
      );
    };
    paint(first);
    wait(1400, erase);
    return () => {
      window.clearTimeout(timer);
      el.textContent = first;
      mover.style.transform = "";
    };
  }, [box, line, first, on]);
}
