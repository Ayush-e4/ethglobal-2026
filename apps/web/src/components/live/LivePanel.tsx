"use client";

import { useEffect, useRef, useState } from "react";
import { type LiveStatus, proofCount, useLiveEvents } from "@/lib/live";
import { LiveTimeline } from "./LiveTimeline";

const DOT: Record<LiveStatus, string> = {
  live: "bg-ok",
  connecting: "bg-saffron",
  offline: "bg-bad",
};
const SAYS: Record<LiveStatus, string> = {
  live: "Live",
  connecting: "Connecting…",
  offline: "Offline: reconnecting",
};

/**
 * The live view of one chat: a header, and the vertical timeline of everything that happens under
 * it, escrow and signatures and payouts included, each with the link that proves it. It is
 * opened beside the conversation (desktop) or as a sheet (phone) from the chat's header.
 */
export function LivePanel({ chatId, onClose }: { chatId: string; onClose?: () => void }) {
  const { events, status, fresh } = useLiveEvents(chatId, true);
  const proofs = proofCount(events);
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true); // keeps the newest step in view until you scroll yourself
  const latest = events.filter((e) => e.state !== "next").length;

  // biome-ignore lint/correctness/useExhaustiveDependencies: follow whenever a step is added
  useEffect(() => {
    if (!following) return;
    const rows = scroller.current?.querySelectorAll("[data-live-id]");
    const last = rows
      ? Array.from(rows)
          .filter((r) => !r.classList.contains("is-next"))
          .at(-1)
      : null;
    const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    last?.scrollIntoView({ block: "nearest", behavior: quiet ? "auto" : "smooth" });
  }, [latest, following]);
  return (
    <section aria-label="Live view" className="flex h-full min-h-0 flex-col bg-white">
      <header className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="flex items-center gap-2 text-[15px] font-bold tracking-tight">
            Live view
            <span className="flex items-center gap-1.5 rounded-full bg-side px-2 py-0.5 text-[11px] font-semibold text-ink-3">
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${DOT[status]} ${status === "live" ? "animate-pulse motion-reduce:animate-none" : ""}`}
              />
              {SAYS[status]}
            </span>
          </h2>
          <p className="text-[12.5px] text-ink-3">
            {proofs > 0
              ? `${proofs} ${proofs === 1 ? "proof" : "proofs"} you can check on Hedera`
              : "Everything that happens here, with proof"}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the live view"
            className="press flex size-9 flex-none items-center justify-center rounded-full text-ink-3 hover:bg-side"
          >
            <span aria-hidden className="text-xl leading-none">
              ×
            </span>
          </button>
        )}
      </header>
      <div
        ref={scroller}
        onWheel={() => setFollowing(false)}
        onTouchMove={() => setFollowing(false)}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 pb-8"
      >
        {events.length ? (
          <LiveTimeline events={events} />
        ) : (
          <p className="pt-10 text-center text-sm text-muted">
            {fresh
              ? "Nothing yet. Ask something and watch it happen here."
              : "Opening the live view…"}
          </p>
        )}
        {!following && latest > 0 && (
          <button
            type="button"
            onClick={() => setFollowing(true)}
            className="press sticky bottom-0 mx-auto mt-2 flex min-h-9 items-center gap-1.5 rounded-full bg-teal px-4 text-[13px] font-semibold text-white shadow-lg"
          >
            Follow the latest ↓
          </button>
        )}
      </div>
    </section>
  );
}
