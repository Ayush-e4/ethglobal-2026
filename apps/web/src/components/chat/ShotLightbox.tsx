"use client";

import { useEffect, useRef, useState } from "react";
import { altOf, type ShotItem, stepLabel } from "@/lib/shots";

/**
 * A screenshot full size, over the page: Esc, the close button, a tap outside or a swipe down
 * closes it; arrows (keys or swipes left and right) go through the others. A modal <dialog>, so
 * focus stays inside and goes back where it was; the page behind doesn't scroll.
 */
export function ShotLightbox({
  items,
  index,
  agentName,
  onIndex,
  onClose,
}: {
  items: ShotItem[];
  index: number;
  agentName: string;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [gone, setGone] = useState<string[]>([]); // pictures the agent no longer keeps
  const item = items[index];
  const many = items.length > 1;
  const go = (d: number) => onIndex((index + d + items.length) % items.length);

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal?.();
    document.body.style.overflow = "hidden";
    return () => {
      dialog?.close?.();
      document.body.style.overflow = "";
      was?.focus?.({ preventScroll: true });
    };
  }, []);

  if (!item) return null;
  return (
    <dialog
      ref={ref}
      aria-label={altOf(item, agentName)}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        if (many && e.key === "ArrowRight") go(1);
        if (many && e.key === "ArrowLeft") go(-1);
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current = t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={(e) => {
        const start = touch.current;
        const t = e.changedTouches[0];
        touch.current = null;
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (dy > 60 && Math.abs(dy) > Math.abs(dx)) onClose();
        else if (many && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
      }}
      className="fade-in m-0 h-dvh max-h-none w-screen max-w-none bg-ink/90 p-0 backdrop:bg-transparent"
    >
      <div className="pointer-events-none flex h-full flex-col items-center justify-center gap-3 px-4 pt-[max(16px,env(safe-area-inset-top))] pb-[max(16px,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="pointer-events-auto absolute top-[max(12px,env(safe-area-inset-top))] right-3 flex size-11 items-center justify-center rounded-full bg-white/15 text-2xl leading-none text-white hover:bg-white/25"
        >
          ×
        </button>
        {gone.includes(item.url) ? (
          <p className="rounded-lg border border-dashed border-white/40 px-6 py-16 text-center text-sm text-white/80">
            {agentName} no longer keeps this screenshot (they last about an hour).
          </p>
        ) : (
          // biome-ignore lint/performance/noImgElement: an owner-only screenshot from our own API
          <img
            key={item.url}
            src={item.url}
            alt={altOf(item, agentName)}
            onError={() => setGone((g) => [...g, item.url])}
            className="pointer-events-auto max-h-[78dvh] w-auto max-w-full rounded-lg bg-white object-contain shadow-2xl"
          />
        )}
        <div className="pointer-events-auto flex w-full max-w-3xl items-center justify-between gap-3 text-white">
          {many ? (
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label="Previous screenshot"
              className="flex size-11 flex-none items-center justify-center rounded-full bg-white/15 text-xl hover:bg-white/25"
            >
              ‹
            </button>
          ) : (
            <span />
          )}
          <p className="min-w-0 flex-1 text-center text-sm">
            <span className="block break-words">{item.caption}</span>
            <span className="text-xs text-white/70">
              {stepLabel(item)}
              {many && ` · ${index + 1} of ${items.length}`}
            </span>
          </p>
          {many ? (
            <button
              type="button"
              onClick={() => go(1)}
              aria-label="Next screenshot"
              className="flex size-11 flex-none items-center justify-center rounded-full bg-white/15 text-xl hover:bg-white/25"
            >
              ›
            </button>
          ) : (
            <span />
          )}
        </div>
      </div>
    </dialog>
  );
}
