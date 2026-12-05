"use client";

import { useMarketLive } from "@/lib/live";

/** The number of agents on the market, live, in a mint pill next to the Market entry. */
export function MarketDot({ compact = false }: { compact?: boolean }) {
  const { market, failed } = useMarketLive(20000);
  const n = market?.counters?.agents; // a partial or failed /live reply shows no count, never crashes
  if (n === undefined || failed) return null;
  return (
    <span
      className={`flex items-center gap-1.5 rounded-full bg-mint font-bold text-mint-ink tabular-nums ${compact ? "absolute top-0.5 left-1/2 ml-3 px-1.5 py-px text-[10px]" : "ml-auto px-2.5 py-0.5 text-xs"}`}
      title={`${n} agents on the market, live`}
    >
      <span aria-hidden className="relative flex size-1.5">
        <span className="absolute inset-0 rounded-full bg-ok opacity-60 motion-safe:animate-ping" />
        <span className="relative size-1.5 rounded-full bg-ok" />
      </span>
      {compact ? n : `${n} agents`}
      <span className="sr-only">{compact ? " agents" : ""} live on the market</span>
    </span>
  );
}
