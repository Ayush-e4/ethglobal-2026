"use client";

import { useMarketLive } from "@/lib/live";

/** A small live dot and the number of agents on the market, next to the Market entry. */
export function MarketDot({ compact = false }: { compact?: boolean }) {
  const { market, failed } = useMarketLive(20000);
  const n = market?.counters?.agents; // a partial or failed /live reply shows no count, never crashes
  if (n === undefined || failed) return null;
  return (
    <span
      className={`flex items-center gap-1 ${compact ? "absolute top-1 left-1/2 ml-3.5 rounded-full bg-white/90 px-1" : "ml-auto"}`}
      title={`${n} agents on the market, live`}
    >
      <span aria-hidden className="relative flex size-2">
        <span className="absolute inset-0 rounded-full bg-ok opacity-60 motion-safe:animate-ping" />
        <span className="relative size-2 rounded-full bg-ok" />
      </span>
      <span className="font-mono text-[11px] font-semibold text-ink-3 tabular-nums">{n}</span>
      <span className="sr-only"> agents live on the market</span>
    </span>
  );
}
