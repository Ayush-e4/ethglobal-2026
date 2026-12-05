"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

const STICK = 72; // this close to the bottom (px) counts as "at the bottom"
const AWAY = 240; // further up than this shows "Jump to latest"

const fromBottom = () =>
  document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);

/**
 * Keeps the newest reply in view while it streams, but only for someone already at the bottom:
 * scroll up to read and nothing pulls you down (a "Jump to latest" pill offers the way back).
 * Content growing anywhere (text, a card arriving, an image loading) re-pins only when pinned.
 */
export function useStickToBottom(content: RefObject<HTMLElement | null>) {
  const pinned = useRef(true);
  const quietUntil = useRef(0); // a smooth jump is under way: its scroll events aren't the reader's
  const [away, setAway] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      if (performance.now() < quietUntil.current) return;
      const d = fromBottom();
      pinned.current = d < STICK;
      setAway(d > AWAY);
    };
    const onGrow = () => {
      if (pinned.current) window.scrollTo({ top: document.documentElement.scrollHeight });
      else setAway(fromBottom() > AWAY);
    };
    const ro = new ResizeObserver(onGrow);
    if (content.current) ro.observe(content.current);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onGrow); // the keyboard opening on a phone
    return () => {
      ro.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onGrow);
    };
  }, [content]);

  /** To the newest message (and pinned there again): after sending, or from the pill. */
  const toBottom = useCallback((smooth = true) => {
    pinned.current = true;
    setAway(false);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const glide = smooth && !still;
    quietUntil.current = glide ? performance.now() + 700 : 0;
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: glide ? "smooth" : "auto",
    });
  }, []);

  return { away, toBottom };
}
