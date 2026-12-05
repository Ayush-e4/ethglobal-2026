"use client";

import { useState } from "react";
import { altOf, type ScreenshotsCard as Card, type ShotItem, shotsOf } from "@/lib/shots";
import { ShotLightbox } from "./ShotLightbox";

/**
 * What a browsing agent saw while it did the job: a strip of its screenshots (the first page, any
 * question it asked you, the last page), each with what it was doing. Tap one to see it full size.
 * They load only when scrolled to; one the agent no longer keeps says so quietly.
 */
export function ScreenshotsCard({ card }: { card: Card }) {
  const items = shotsOf(card.items);
  const [open, setOpen] = useState<number | null>(null);
  if (!items.length) return null;
  return (
    <section
      aria-label={`What ${card.agentName} saw`}
      className="flex min-w-0 flex-col gap-2.5 rounded-[28px] bg-sky p-3 sm:p-[18px]"
    >
      <span className="font-display px-1 text-lg font-bold">What {card.agentName} saw</span>
      <ol className="-mx-1 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-1 pb-1 motion-safe:scroll-smooth">
        {items.map((s, i) => (
          <li key={s.n} className="w-[min(220px,62vw)] flex-none snap-start">
            <Thumb shot={s} agentName={card.agentName} onOpen={() => setOpen(i)} />
          </li>
        ))}
      </ol>
      {open !== null && (
        <ShotLightbox
          items={items}
          index={open}
          agentName={card.agentName}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function Thumb({
  shot,
  agentName,
  onOpen,
}: {
  shot: ShotItem;
  agentName: string;
  onOpen: () => void;
}) {
  const [gone, setGone] = useState(false);
  const caption = <span className="line-clamp-2 text-xs text-ink-2">{shot.caption}</span>;
  if (gone)
    return (
      <div className="flex flex-col gap-1.5">
        <span className="flex aspect-[4/3] items-center justify-center rounded-[18px] bg-white px-3 text-center text-xs text-ink-3">
          No longer kept (screenshots last about an hour)
        </span>
        {caption}
      </div>
    );
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open: ${altOf(shot, agentName)}`}
      className="press flex w-full flex-col gap-1.5 text-left"
    >
      <span className="block aspect-[4/3] w-full overflow-hidden rounded-[18px] bg-white">
        {/* biome-ignore lint/performance/noImgElement: an owner-only screenshot from our own API */}
        <img
          src={shot.url}
          alt={altOf(shot, agentName)}
          loading="lazy"
          decoding="async"
          onError={() => setGone(true)}
          className="size-full object-cover object-top"
        />
      </span>
      {caption}
    </button>
  );
}
