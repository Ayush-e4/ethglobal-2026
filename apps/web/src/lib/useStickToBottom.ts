"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

const STICK = 72; // this close to the bottom (px) counts as "at the bottom"
const AWAY = 240; // further up than this shows "Jump to latest"
const INTENT_MS = 800; // a scroll this soon after a wheel, touch or key is the reader's own

const fromBottom = () =>
  document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/**
 * Keeps the newest reply in view while it streams, but only for someone already at the bottom:
 * scroll up to read and nothing pulls you down (a "Jump to latest" pill offers the way back).
 * Only the reader's own scrolling (wheel, touch, keys, the scrollbar) unpins; our own scrolling
 * never does, so a glide to the bottom that content outgrows still ends at the bottom. Content
 * growing anywhere (text, a card arriving, an image loading) re-pins only when pinned.
 */
export function useStickToBottom(content: RefObject<HTMLElement | null>) {
  const pinned = useRef(true);
  const [away, setAway] = useState(false);

  useEffect(() => {
    let intent = 0;
    const mine = () => {
      intent = performance.now();
    };
    const onKey = (e: KeyboardEvent) => {
      const field = (e.target as HTMLElement | null)?.closest?.("input, textarea, select");
      if (SCROLL_KEYS.has(e.key) && !field) mine();
    };
    const onPointer = (e: PointerEvent) => {
      if (e.target === document.documentElement) mine(); // the page's scrollbar
    };
    const onScroll = () => {
      const d = fromBottom();
      if (d < STICK) pinned.current = true;
      else if (performance.now() - intent < INTENT_MS) pinned.current = false;
      setAway(d > AWAY);
    };
    const onGrow = () => {
      if (pinned.current) window.scrollTo({ top: document.documentElement.scrollHeight });
      else setAway(fromBottom() > AWAY);
    };
    const ro = new ResizeObserver(onGrow);
    if (content.current) ro.observe(content.current);
    const opts = { passive: true } as const;
    window.addEventListener("scroll", onScroll, opts);
    window.addEventListener("wheel", mine, opts);
    window.addEventListener("touchmove", mine, opts);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer, opts);
    window.addEventListener("resize", onGrow); // the keyboard opening on a phone
    return () => {
      ro.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", mine);
      window.removeEventListener("touchmove", mine);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("resize", onGrow);
    };
  }, [content]);

  /** To the newest message (and pinned there again): after sending, or from the pill. */
  const toBottom = useCallback((smooth = true) => {
    pinned.current = true;
    setAway(false);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: smooth && !still ? "smooth" : "auto",
    });
  }, []);

  return { away, toBottom };
}
