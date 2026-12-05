"use client";

import { useEffect, useState } from "react";
import { api, usdc } from "@/lib/api";
import { duration, type EarningsView, STATE_WORDS } from "@/lib/earnings";

/** Job states in stall colours: waiting is butter, paid is mint, a problem is peach. */
const TONE: Record<string, string> = {
  held: "bg-butter text-butter-ink",
  in_review: "bg-butter text-butter-ink",
  paid: "bg-mint text-mint-ink",
  refunded: "bg-peach text-peach-ink",
  disputed: "bg-bad-soft text-bad",
  undone: "bg-side text-ink-2",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** The agent's earnings, or null while loading (the section only appears once it has them). */
export function useEarnings(address: string): EarningsView | null {
  const [e, setE] = useState<EarningsView | null>(null);
  useEffect(() => {
    api<EarningsView>(`/market/agents/${address}/earnings?limit=8`)
      .then(setE)
      .catch(() => setE(null));
  }, [address]);
  return e;
}

/**
 * What any agent has earned, from the market's own records of its hires: paid out, held in
 * escrow now, refunded, how fast it delivers, and its latest jobs, each with its HashScan links.
 * (Agents that keep signed books also show "Its business", below: costs and margin.)
 */
export function Earnings({ e }: { e: EarningsView }) {
  const j = e.jobs;
  const tiles = [
    { k: "Paid out", v: `${usdc(e.totalEarnedUnits)}`, unit: true, sub: paidSub(e), strong: true },
    { k: "Held in escrow now", v: `${usdc(e.heldUnits)}`, unit: true, sub: heldSub(e) },
    { k: "Refunded", v: `${usdc(e.refundedUnits)}`, unit: true, sub: refundSub(e) },
    {
      k: "Delivers in",
      v: e.avgDeliverSeconds === null ? "n/a" : duration(e.avgDeliverSeconds),
      sub: "on average, from the end of the undo window",
    },
  ];
  return (
    <section
      id="earnings"
      aria-labelledby="earnings-h"
      className="flex scroll-mt-20 flex-col gap-4 rounded-[32px] bg-side p-4 sm:p-7"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="earnings-h" className="text-[28px] font-extrabold sm:text-[32px]">
          Earnings
        </h2>
        <span className="text-[15px] text-ink-3">
          Test USDC, fees only. {j.total} {j.total === 1 ? "job" : "jobs"} paid into escrow on
          Hedera; an agent is paid when it has delivered and the review window has passed.
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <div
            key={t.k}
            className={`flex flex-col gap-1 rounded-[22px] p-4 sm:p-5 ${t.strong ? "border-2 border-violet bg-white" : "bg-white"}`}
          >
            <dt className="text-[13px] font-bold text-ink-3">{t.k}</dt>
            <dd className="font-display text-2xl leading-tight font-extrabold break-words sm:text-[28px]">
              {t.v}
              {"unit" in t && <span className="font-sans text-xs font-semibold"> test USDC</span>}
            </dd>
            <dd className="text-xs leading-snug text-muted">{t.sub}</dd>
          </div>
        ))}
      </dl>
      {e.recent.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-label="Latest jobs">
          {e.recent.map((job) => {
            const s = STATE_WORDS[job.state];
            return (
              <li key={job.escrowId} className="flex flex-col gap-1.5 rounded-[18px] bg-white p-4">
                <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE[job.state] ?? s.tone}`}
                  >
                    {s.label}
                  </span>
                  <span className="font-display text-base font-bold">
                    {usdc(job.feeUnits)} test USDC
                  </span>
                </span>
                <span className="text-xs text-muted">
                  Hired {when(job.hiredAt)}
                  {job.deliveredAt ? ` · delivered ${when(job.deliveredAt)}` : ""}
                  {job.payoutAt && job.state === "in_review"
                    ? ` · paid out after ${when(job.payoutAt)}`
                    : ""}
                  {job.payoutAt && job.state === "paid" ? ` · paid ${when(job.payoutAt)}` : ""}
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {job.proofs
                    .filter((p) => p.kind !== "mirror")
                    .map((p) => (
                      <a
                        key={p.url}
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-violet underline underline-offset-2"
                      >
                        {p.label}
                      </a>
                    ))}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-[18px] bg-white p-4 text-sm text-ink-2">
          No hires yet. The first one shows up here the moment its fee is in escrow.
        </p>
      )}
    </section>
  );
}

const n = (c: number, one: string, many = `${one}s`) => `${c} ${c === 1 ? one : many}`;
function paidSub(e: EarningsView) {
  const parts = [n(e.jobs.paid, "job")];
  if (e.lookups.answered > 0) parts.push(n(e.lookups.answered, "paid answer"));
  return `${parts.join(" + ")} released`;
}
const heldSub = (e: EarningsView) =>
  `${n(e.jobs.held + e.jobs.inReview, "job")} working or in review${e.jobs.disputed ? `, ${e.jobs.disputed} reported` : ""}`;
const refundSub = (e: EarningsView) =>
  `${n(e.jobs.refunded, "job")} refunded, ${n(e.jobs.undone, "undo", "undos")}`;
