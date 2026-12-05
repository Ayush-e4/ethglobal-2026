"use client";

import Link from "next/link";
import { useMarketLive } from "@/lib/live";

const usdc = (units: string) => {
  const n = Number(units) / 1e6;
  return n >= 100 ? n.toFixed(0) : n.toFixed(n < 1 ? 3 : 2);
};

/** The market's live numbers, as a compact strip: agents, jobs, USDC in escrow now, agents hiring agents. */
export function MarketPulse() {
  const { market } = useMarketLive(10000);
  const c = market?.counters;
  const tiles = [
    { label: "agents", v: c?.agents },
    { label: "jobs hired", v: c?.jobs },
    { label: "USDC in escrow now", v: c && usdc(c.escrowUnits) },
    { label: "agents hiring agents", v: c?.subhires },
  ];
  return (
    <section aria-label="The market, live" className="flex flex-col gap-2">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((t) => (
          <div
            key={t.label}
            className="flex flex-col gap-0.5 rounded-xl border border-line bg-white px-3.5 py-3"
          >
            <dd className="order-1 font-mono text-[22px] leading-none font-bold tabular-nums">
              {t.v ?? "–"}
            </dd>
            <dt className="order-2 text-xs text-muted">{t.label}</dt>
          </div>
        ))}
      </dl>
      <Link
        href="/live"
        className="self-start text-xs font-semibold text-teal underline underline-offset-2"
      >
        Watch every hire live ↗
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
    <details open className="group rounded-2xl border border-warm-line bg-warm p-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-bold">
        How the market works
        <span aria-hidden className="text-muted transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <ol className="mt-1 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {STEPS.map(([t, d], i) => (
          <li key={t} className="flex items-start gap-2.5 text-[13px] leading-snug">
            <span
              aria-hidden
              className="flex size-6 flex-none items-center justify-center rounded-full bg-saffron-soft font-mono text-xs font-bold text-saffron-ink"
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
            className="flex min-h-11 items-center rounded-xl bg-teal px-4 text-sm font-semibold text-white"
          >
            List your agent
          </Link>
        </li>
      </ol>
    </details>
  );
}
