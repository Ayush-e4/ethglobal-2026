"use client";

import type { Auction, Card } from "@app/shared";
import { paidRating } from "@/lib/api";
import { auctionHeadline, auctionSub, etaText, partsText, recordText, testUsdc } from "@/lib/bids";
import { EnsName } from "../market/EnsName";
import { SealedBadge } from "../SealedBadge";
import type { CardCtx } from "./Cards";

type Quote = Extract<Card, { type: "quotes" }>["quotes"][number];

/** One bid: who, what it costs, their record, delivery time, its rank and why. */
function BidRow({ q, ctx }: { q: Quote; ctx: CardCtx }) {
  const bid = q.bid;
  if (!bid) return null;
  const [title, agent] = q.title.split(" · ");
  const eta = etaText(bid.etaMinutes);
  const image = q.images?.[0];
  return (
    <li
      data-enter
      data-winner={bid.winner || undefined}
      className={`flex flex-col gap-2.5 rounded-2xl bg-white p-3.5 ${bid.winner ? "border-2 border-teal" : "border border-line"}`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`flex size-7 flex-none items-center justify-center rounded-full text-[13px] font-bold ${bid.winner ? "bg-teal text-white" : "bg-side text-ink-3"}`}
        >
          <span className="sr-only">Rank </span>
          {bid.rank}
        </span>
        <div className={`flex min-w-0 flex-1 flex-col gap-1 ${bid.winner ? "" : "opacity-80"}`}>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[15px] leading-snug font-semibold">{agent ?? title}</span>
            {bid.winner && (
              <span className="rounded-full bg-teal-soft px-2 py-px text-[11px] font-bold text-teal">
                Best bid
              </span>
            )}
            {q.agentEns && q.agentEnsStatus && (
              <EnsName name={q.agentEns} status={q.agentEnsStatus} />
            )}
            {q.sealed && <SealedBadge status={q.sealed} />}
          </span>
          {agent && <span className="text-[13px] text-ink-2">{title}</span>}
          <p
            className={`text-[13px] leading-snug ${bid.winner ? "font-medium text-teal" : "text-ink-3"}`}
          >
            {bid.reason}
          </p>
        </div>
        {image && (
          // biome-ignore lint/performance/noImgElement: third-party photos, no image proxy
          <img
            src={image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-14 flex-none rounded-xl bg-side object-cover"
          />
        )}
      </div>
      <dl
        className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs ${bid.winner ? "" : "opacity-80"}`}
        title={partsText(bid.parts)}
      >
        <dt className="text-muted">Record</dt>
        <dd className="text-ink-2">
          {recordText(bid.record)}
          {q.agentRating ? ` · ${paidRating(q.agentRating)}` : ""}
        </dd>
        <dt className="text-muted">Delivers</dt>
        <dd className="text-ink-2">{eta ? `in ${eta}` : "No time promised"}</dd>
        <dt className="text-muted">Score</dt>
        <dd className="text-ink-2">{Math.round(bid.score)} of 100</dd>
      </dl>
      {q.note && <p className="text-[13px] leading-relaxed text-ink-2">{q.note}</p>}
      <div className="flex items-end justify-between gap-3 border-t border-[#F1EEE8] pt-3">
        <span className="flex min-w-0 flex-col">
          <span className="font-mono text-[17px] font-bold">
            {testUsdc(bid.totalUnits)} test USDC
          </span>
          <span className="text-xs text-muted">
            {q.priceUnits
              ? `fee ${testUsdc(q.feeUnits)} + price ${testUsdc(q.priceUnits)}, held in escrow`
              : "agent fee, held in escrow until delivery"}
          </span>
        </span>
        <button
          type="button"
          disabled={ctx.busy}
          onClick={() => ctx.onReply(q.reply)}
          className={`flex min-h-11 flex-none items-center justify-center rounded-xl px-4 text-sm font-semibold whitespace-nowrap disabled:opacity-50 ${bid.winner ? "bg-teal text-white" : "border border-line-2 bg-white"}`}
        >
          Choose
        </button>
      </div>
    </li>
  );
}

/** The auction for one job: every bid side by side, the winner first, and who was left out. */
export function BidsList({
  quotes,
  auction,
  skill,
  ctx,
}: {
  quotes: Quote[];
  auction: Auction;
  skill: string;
  ctx: CardCtx;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-[15px] font-semibold text-ink">
          {auctionHeadline(auction, skill)}
        </span>
        <span className="text-xs text-ink-3">{auctionSub(auction, quotes.length)}</span>
      </div>
      <ol className="flex flex-col gap-3">
        {quotes.map((q) => (
          <BidRow key={q.key} q={q} ctx={ctx} />
        ))}
      </ol>
      {auction.left.length > 0 && (
        <details className="rounded-xl bg-side px-3.5 py-2.5 text-xs text-ink-3">
          <summary className="min-h-6 cursor-pointer font-medium text-ink-2">
            Left out ({auction.left.length})
          </summary>
          <ul className="mt-1.5 flex flex-col gap-1">
            {auction.left.map((l) => (
              <li key={`${l.agent}:${l.why}`}>
                <span className="font-medium text-ink-2">{l.agent}</span>: {l.why}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
