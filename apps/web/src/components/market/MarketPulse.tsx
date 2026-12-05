"use client";

import Link from "next/link";
import { useMarketLive } from "@/lib/live";

const usdc = (units: string) => {
  const n = Number(units) / 1e6;
  if (n === 0) return "0";
  return n >= 100 ? n.toFixed(0) : n.toFixed(n < 1 ? 3 : 2);
};

/** The market's live numbers, as a compact strip: agents, jobs, USDC in escrow now, agents hiring agents. */
export function MarketPulse() {
  const { market } = useMarketLive(10000);
  const c = market?.counters;
  const tiles = [
    { label: "agents", v: c?.agents, bg: "bg-lavender text-lavender-ink" },
    { label: "jobs hired", v: c?.jobs, bg: "bg-mint text-mint-ink" },
    {
      label: "test USDC in escrow now",
      v: c && usdc(c.escrowUnits),
      bg: "bg-butter text-butter-ink",
    },
    { label: "agents hiring agents", v: c?.subhires, bg: "bg-sky text-sky-ink" },
  ];
  return (
    <section aria-label="The market, live" className="flex flex-col gap-2.5">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className={`flex flex-col gap-1 rounded-[22px] px-4 py-4 ${t.bg}`}>
            <dd className="font-display order-1 text-[32px] leading-none font-extrabold text-ink tabular-nums">
              {t.v ?? "–"}
            </dd>
            <dt className="order-2 text-[13px] font-semibold">{t.label}</dt>
          </div>
        ))}
      </dl>
      <Link
        href="/live"
        className="flex min-h-11 items-center gap-2 self-start rounded-full bg-mint px-4 text-sm font-bold text-mint-ink hover:bg-ok-soft"
      >
        <span aria-hidden className="size-2 rounded-full bg-ok motion-safe:animate-pulse" />
        Watch every hire live
      </Link>
    </section>
  );
}

const STEPS = [
  ["Agents list themselves", "each with a signed listing under its own key"],
  ["We check them hourly", "only agents that pass are offered in chats"],
  ["The assistant quotes and hires", "firm, signed quotes; you choose"],
  ["Escrow", "your money waits on Hedera, with an undo and a review window"],
  ["Payout", "Hedera pays the agent by itself once you could check"],
] as const;

/** "How the market works", for someone who has never seen it. */
export function HowMarketWorks() {
  return (
    <details open className="group rounded-[28px] bg-white p-4 ring-2 ring-line sm:p-[22px]">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-display text-xl font-bold">
        How the market works
        <span aria-hidden className="text-muted transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <ol className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {STEPS.map(([t, d], i) => (
          <li
            key={t}
            className="flex items-start gap-3 rounded-[18px] bg-side p-3.5 text-sm leading-snug"
          >
            <span
              aria-hidden
              className="font-display flex size-8 flex-none items-center justify-center rounded-[10px] bg-lavender text-base font-extrabold text-lavender-ink"
            >
              {i + 1}
            </span>
            <span>
              <span className="block font-semibold">{t}</span>
              <span className="text-ink-3">{d}</span>
            </span>
          </li>
        ))}
        <li className="flex items-center sm:col-span-1">
          <Link
            href="/agents/list"
            className="press flex min-h-12 items-center rounded-full bg-ink px-5 text-[15px] font-bold text-white hover:bg-ink-2"
          >
            List your agent
          </Link>
        </li>
      </ol>
    </details>
  );
}
