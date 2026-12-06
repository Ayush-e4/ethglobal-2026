"use client";

import type { Auction, Card } from "@app/shared";
import { paidRating } from "@/lib/api";
import { auctionHeadline, auctionSub, etaText, partsText, recordText, testUsdc } from "@/lib/bids";
import { Mascot } from "../bazaar/Mascot";
import { EnsName } from "../market/EnsName";
import { SealedBadge } from "../SealedBadge";
import type { CardCtx } from "./Cards";

type Quote = Extract<Card, { type: "quotes" }>["quotes"][number];

const pill = "rounded-full bg-side px-3 py-1 text-[13px] font-semibold text-ink-2";

/** One bid: who, what it costs, their record, delivery time, its rank and why, and Hire. */
function BidRow({
  q,
  cheapest,
  ctx,
  ownSeal,
}: {
  q: Quote;
  cheapest: boolean;
  ctx: CardCtx;
  /** Only when bids differ in sealing does each show its own badge. */
  ownSeal: boolean;
}) {
  const bid = q.bid;
  if (!bid) return null;
  const [title, agent] = q.title.split(" · ");
  const name = agent ?? title ?? "";
  const eta = etaText(bid.etaMinutes);
  const image = q.images?.[0];
  const price = testUsdc(bid.totalUnits);
  return (
    <li
      data-enter
      data-winner={bid.winner || undefined}
      className={`flex flex-col gap-3 rounded-[22px] border-2 bg-white p-4 ${bid.winner ? "border-violet" : "border-transparent"}`}
    >
      <div className="flex items-center gap-3">
        <Mascot agent={name} size={48} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="sr-only">Rank {bid.rank}: </span>
            <span className="text-lg leading-snug font-bold">{name}</span>
            {bid.winner ? (
              <span className="rounded-full bg-violet px-2.5 py-0.5 text-xs font-bold text-white">
                Best value
              </span>
            ) : cheapest ? (
              <span className="rounded-full bg-butter px-2.5 py-0.5 text-xs font-bold text-butter-ink">
                Cheapest
              </span>
            ) : (
              <span className="rounded-full bg-side px-2.5 py-0.5 text-xs font-bold text-ink-3">
                No. {bid.rank}
              </span>
            )}
          </span>
          {agent && <span className="text-[13px] text-ink-3">{title}</span>}
          {((q.agentEns && q.agentEnsStatus) || (ownSeal && q.sealed)) && (
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              {q.agentEns && q.agentEnsStatus && (
                <EnsName name={q.agentEns} status={q.agentEnsStatus} />
              )}
              {ownSeal && q.sealed && <SealedBadge status={q.sealed} />}
            </span>
          )}
        </div>
        <div className="flex flex-none flex-col items-end text-right">
          <span className="font-display text-[22px] leading-none font-extrabold sm:text-[26px]">
            {price}
          </span>
          <span className="mt-1 text-xs text-muted">test USDC</span>
        </div>
      </div>
      <ul className="flex flex-wrap gap-1.5" title={partsText(bid.parts)}>
        <li className={pill}>
          {recordText(bid.record)}
          {q.agentRating ? ` · ${paidRating(q.agentRating)}` : ""}
        </li>
        <li className={pill}>{eta ? `Delivers in ${eta}` : "No time promised"}</li>
      </ul>
      <div className="flex items-start gap-3">
        <p
          className={`min-w-0 flex-1 text-[15px] leading-snug ${bid.winner ? "font-medium text-ink" : "text-ink-3"}`}
        >
          {bid.reason}
        </p>
        {image && (
          // biome-ignore lint/performance/noImgElement: third-party photos, no image proxy
          <img
            src={image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-14 flex-none rounded-[14px] bg-side object-cover"
          />
        )}
      </div>
      {q.note && <p className="text-sm leading-relaxed text-ink-3">{q.note}</p>}
      <span className="text-xs text-muted">
        {q.priceUnits
          ? `Fee ${testUsdc(q.feeUnits)} + price ${testUsdc(q.priceUnits)}, held in escrow`
          : "Agent fee, held in escrow until delivery"}
      </span>
      <button
        type="button"
        disabled={ctx.busy}
        onClick={() => ctx.onReply(q.reply)}
        className={`press flex min-h-12 w-full items-center justify-center rounded-[14px] px-4 text-[15px] font-bold disabled:opacity-50 ${bid.winner ? "bg-violet text-white hover:bg-violet-dark" : "border-2 border-ink bg-white text-ink hover:bg-side"}`}
      >
        Hire {name} for {price}
      </button>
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
  // "Cheapest" goes to the lowest price, unless that bid already won.
  const totals = quotes.map((q) => Number(q.bid?.totalUnits ?? Number.POSITIVE_INFINITY));
  const low = Math.min(...totals);
  const lows = totals.filter((t) => t === low).length;
  // Sealing is the same promise for every bid here: say it once, for the card.
  const sealed = quotes.every((q) => q.sealed)
    ? quotes.every((q) => q.sealed === "verified")
      ? "verified"
      : "unverified"
    : null;
  return (
    <div className="flex flex-col gap-3 rounded-[28px] bg-lavender p-3 sm:p-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-1">
        <span className="font-display text-lg font-bold text-ink">
          {auctionHeadline(auction, skill)}
        </span>
        <span className="text-[13px] font-semibold text-lavender-ink">
          {auctionSub(auction, quotes.length)}
        </span>
        {sealed && (
          <span className="basis-full">
            <SealedBadge status={sealed} />
          </span>
        )}
      </div>
      <ol className="flex flex-col gap-3">
        {quotes.map((q, i) => (
          <BidRow
            key={q.key}
            q={q}
            cheapest={quotes.length > 1 && lows === 1 && totals[i] === low}
            ctx={ctx}
            ownSeal={!sealed}
          />
        ))}
      </ol>
      {auction.left.length > 0 && (
        <details className="rounded-[18px] bg-white/70 px-4 py-1 text-[13px] text-ink-3">
          <summary className="flex min-h-11 cursor-pointer items-center font-bold text-lavender-ink">
            Left out ({auction.left.length})
          </summary>
          <ul className="flex flex-col gap-1.5 pb-2.5">
            {auction.left.map((l) => (
              <li key={`${l.agent}:${l.why}`}>
                <span className="font-semibold text-ink">{l.agent}</span>: {l.why}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 px-1 text-[13px] text-ink-3">
        <span>Nothing is paid until you choose. Then it waits in escrow on Hedera.</span>
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center font-bold text-violet">
            How bids rank
          </summary>
          <p className="max-w-[340px] pb-2">
            Each bid scores out of 100: price 40, record 30, trust 20, delivery time 10. Trust is a
            verified ENS name and a sealing key that name confirms. A bid whose name does not match
            its key is left out.
          </p>
        </details>
      </div>
    </div>
  );
}
