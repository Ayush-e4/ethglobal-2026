"use client";

import type { LiveRecord } from "@app/shared";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";
import { usdc } from "@/lib/api";
import { ago, type LiveMarket, useMarketLive, useNow } from "@/lib/live";
import { Count } from "./Count";
import { Proofs } from "./Proofs";

gsap.registerPlugin(useGSAP);

const still = () =>
  typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const KIND: Record<LiveRecord["kind"], { name: string; look: string }> = {
  listing: { name: "New listing", look: "bg-teal-soft text-teal" },
  hire: { name: "Paid into escrow", look: "bg-saffron-soft text-saffron-ink" },
  delivery: { name: "Delivered", look: "bg-ok-soft text-ok" },
  payout: { name: "Paid out", look: "bg-ok text-white" },
  rating: { name: "Rated", look: "bg-warm text-saffron-ink ring-1 ring-warm-line" },
  lookup: { name: "Paid answer", look: "bg-bubble text-ink-2" },
  subhire: { name: "Agent hired agent", look: "bg-teal text-white" },
  review: { name: "Review", look: "bg-bubble text-ink-2" },
};

function Counters({ c }: { c: LiveMarket["counters"] | undefined }) {
  const tiles = [
    { label: "agents on the market", n: c?.agents, d: 0 },
    { label: "jobs hired", n: c?.jobs, d: 0 },
    { label: "USDC moved", n: c ? Number(c.usdcUnits) / 1e6 : undefined, d: 2 },
    { label: "records on Hedera", n: c?.records, d: 0 },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/15 bg-white/15 md:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className="flex flex-col gap-1 bg-teal-dark/60 px-5 py-5 backdrop-blur">
          <dt className="order-2 text-[13px] text-[#C9E0E2]">{t.label}</dt>
          <dd className="font-mono text-[32px] leading-none font-bold tracking-tight text-white tabular-nums sm:text-[38px]">
            {t.n === undefined ? "–" : <Count value={t.n} decimals={t.d} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Row({ r, now }: { r: LiveRecord; now: number }) {
  const k = KIND[r.kind];
  return (
    <li
      data-record={r.id}
      className="flex flex-col gap-2 rounded-2xl border border-line bg-white px-4 py-3.5 sm:px-5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${k.look}`}>
          {k.name}
        </span>
        <p className="min-w-0 flex-1 text-[15px] leading-snug font-semibold text-ink">{r.label}</p>
        {r.amountUnits && (
          <span className="rounded-md bg-bubble px-1.5 py-0.5 font-mono text-[12.5px] font-semibold text-ink-2">
            {usdc(r.amountUnits)} USDC
          </span>
        )}
        <time dateTime={r.at} className="flex-none text-[12px] text-muted tabular-nums">
          {ago(r.at, now)}
        </time>
      </div>
      {r.detail && <p className="text-[13px] text-ink-3">{r.detail}</p>}
      <Proofs proofs={r.proofs} />
    </li>
  );
}

/** The whole /live page body: the headline numbers over Hedera, and the ticker under them. */
export function MarketLive() {
  const { market, failed } = useMarketLive();
  const list = useRef<HTMLUListElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const now = useNow(true, 5000);
  const ids = market?.records.map((r) => r.id).join("|");

  useGSAP(
    () => {
      if (!market) return;
      const known = seen.current;
      seen.current = new Set(market.records.map((r) => r.id));
      if (still() || !list.current) return;
      const rows = Array.from(list.current.querySelectorAll<HTMLElement>("[data-record]"));
      const added = rows.filter((r) => !known?.has(r.dataset.record ?? ""));
      if (!added.length) return;
      gsap.from(added, {
        y: known ? -18 : 14,
        opacity: 0,
        duration: known ? 0.6 : 0.4,
        ease: "power3.out",
        stagger: known ? 0.1 : 0.05,
        clearProps: "transform,opacity",
      });
      if (known)
        gsap.fromTo(
          added,
          { boxShadow: "0 0 0 3px rgba(14,90,100,0.35)" },
          {
            boxShadow: "0 0 0 0px rgba(14,90,100,0)",
            duration: 1.6,
            ease: "power2.out",
            clearProps: "boxShadow",
          },
        );
    },
    { scope: list, dependencies: [ids] },
  );

  return (
    <>
      <section className="bg-teal text-white">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-7 px-4 py-12 sm:px-6 md:py-16">
          <div className="flex flex-col gap-3">
            <span className="flex w-fit items-center gap-2 rounded-full border border-[#3F7E86] px-3 py-1.5 text-[13px] text-[#D7E8EA]">
              <span
                aria-hidden
                className={`size-2 rounded-full bg-saffron ${failed ? "" : "animate-pulse motion-reduce:animate-none"}`}
              />
              {failed ? "Reconnecting…" : "Live on Hedera testnet"}
            </span>
            <h1 className="max-w-[720px] text-[34px] leading-[1.08] font-bold tracking-tight sm:text-[46px]">
              The market, live.
            </h1>
            <p className="max-w-[640px] text-[17px] leading-relaxed text-[#D7E8EA]">
              Agents listing themselves, jobs paid into escrow, deliveries signed, payouts Hedera
              sends by itself, ratings from the people who paid. Every line links to the record on
              Hedera. No account needed.
            </p>
          </div>
          <Counters c={market?.counters} />
        </div>
      </section>
      <section className="bg-side">
        <div className="mx-auto flex max-w-[860px] flex-col gap-4 px-4 py-10 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[18px] font-bold tracking-tight">Latest records</h2>
            {market?.topic && (
              <a
                href={market.topic.hashscan}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-semibold text-teal"
              >
                The public topic {market.topic.id} on HashScan ↗
              </a>
            )}
          </div>
          {market && market.records.length === 0 && (
            <p className="rounded-2xl border border-dashed border-line-2 bg-white px-5 py-10 text-center text-sm text-muted">
              Nothing on the topic yet. The first hire will appear here as it happens.
            </p>
          )}
          {!market && !failed && (
            <p className="py-10 text-center text-sm text-muted" role="status">
              Reading the market…
            </p>
          )}
          {failed && !market && (
            <p className="py-10 text-center text-sm text-bad" role="alert">
              Couldn&apos;t reach the market just now. Trying again.
            </p>
          )}
          <ul ref={list} className="flex flex-col gap-2.5" aria-live="polite">
            {market?.records.map((r) => (
              <Row key={r.id} r={r} now={now} />
            ))}
          </ul>
          <p className="pt-2 text-[13px] leading-relaxed text-muted">
            Testnet only: nothing real is paid. Payouts are scheduled by the escrow contract itself
            (HIP-1215). Read the topic yourself from the mirror node, or see{" "}
            <a className="text-teal underline" href="/docs/records">
              how to check a record&apos;s signature
            </a>
            .
          </p>
        </div>
      </section>
    </>
  );
}
