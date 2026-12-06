"use client";

import type { Auction, Card } from "@app/shared";
import { auctionHeadline, bidTag, testUsdc } from "@/lib/bids";
import { Mascot } from "../bazaar/Mascot";
import { BidDetails } from "./BidDetails";
import type { CardCtx } from "./Cards";
import { VerifiedMark } from "./Details";

type Quote = Extract<Card, { type: "quotes" }>["quotes"][number];

/** The name a bid is shown by: "Research brief · Quill" is Quill. */
const bidName = (q: Quote) => {
  const [title, agent] = q.title.split(" · ");
  return agent ?? title ?? "";
};

/** One bid, at a glance: who, what it costs, one plain reason, and Hire. */
function BidRow({ q, tag, ctx }: { q: Quote; tag: string | null; ctx: CardCtx }) {
  const bid = q.bid;
  if (!bid) return null;
  const name = bidName(q);
  const price = testUsdc(bid.totalUnits);
  const image = q.images?.[0];
  return (
    <li
      data-enter
      data-winner={bid.winner || undefined}
      className={`flex flex-col gap-4 rounded-[22px] border-2 bg-white p-4 sm:flex-row sm:items-center sm:gap-5 ${bid.winner ? "border-violet" : "border-transparent"}`}
    >
      <div className="flex items-center gap-3 sm:min-w-0 sm:flex-1">
        <Mascot agent={name} size={bid.winner ? 52 : 44} />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <span className="flex max-w-full min-w-0 items-center gap-1.5">
            <span className="truncate text-lg leading-snug font-bold">{name}</span>
            {q.agentEnsStatus === "verified" && <VerifiedMark />}
          </span>
          {tag && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${bid.winner ? "bg-violet text-white" : "bg-side text-ink-3"}`}
            >
              {tag}
            </span>
          )}
        </div>
        {image && (
          // biome-ignore lint/performance/noImgElement: third-party photos, no image proxy
          <img
            src={image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-12 flex-none rounded-[14px] bg-side object-cover"
          />
        )}
        <span className="font-display flex-none text-[26px] leading-none font-extrabold">
          {price}
        </span>
      </div>
      <button
        type="button"
        disabled={ctx.busy}
        onClick={() => ctx.onReply(q.reply)}
        className={`press flex min-h-12 w-full items-center justify-center rounded-[14px] px-4 sm:w-auto sm:min-w-[168px] sm:flex-none text-[15px] font-bold disabled:opacity-50 ${bid.winner ? "bg-violet text-white hover:bg-violet-dark" : "border-2 border-line-2 bg-white text-ink hover:border-ink"}`}
      >
        Hire {name}
      </button>
    </li>
  );
}

/** The auction for one job: the bids, best first, each one tap to hire. The rest is in Details. */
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
    <div className="flex flex-col gap-3 rounded-[28px] bg-lavender p-3 sm:p-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-1 pt-1">
        <span className="font-display text-lg font-bold text-ink">
          {auctionHeadline(auction, skill)}
        </span>
        <span className="text-xs font-semibold text-lavender-ink">in test USDC</span>
      </div>
      <ol className="flex flex-col gap-3">
        {quotes.map((q) => (
          <BidRow key={q.key} q={q} tag={bidTag(q, quotes)} ctx={ctx} />
        ))}
      </ol>
      <div className="relative">
        <span className="absolute top-0 right-1 flex min-h-11 items-center text-[13px] font-medium text-lavender-ink">
          You only pay when it's done
        </span>
        <BidDetails quotes={quotes} auction={auction} />
      </div>
    </div>
  );
}
