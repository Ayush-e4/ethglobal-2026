"use client";

import type { Card } from "@app/shared";
import { useContext, useRef, useState } from "react";
import { paidRating, usdc } from "@/lib/api";
import { FreshTurn, useEnter } from "@/lib/native/motion";
import { PinIcon, StarIcon } from "../icons";
import { EnsName } from "../market/EnsName";
import { SealedBadge } from "../SealedBadge";
import { BidsList } from "./BidsList";
import type { CardCtx } from "./Cards";

type QuotesCardData = Extract<Card, { type: "quotes" }>;
type Quote = QuotesCardData["quotes"][number];

const money = (n: number, currency?: string) =>
  currency === "INR" || !currency
    ? `₹${Math.round(n).toLocaleString("en-IN")}`
    : `${Math.round(n).toLocaleString()} ${currency}`;

/** The offer's photos: swipe through them (third-party images, so no referrer is sent). */
function Photos({ q }: { q: Quote }) {
  const [broken, setBroken] = useState<string[]>([]);
  const images = (q.images ?? []).filter((u) => !broken.includes(u));
  if (images.length === 0) return null;
  return (
    <div className="relative">
      <div className="flex snap-x snap-mandatory overflow-x-auto rounded-t-[20px] [scrollbar-width:none]">
        {images.map((src, i) => (
          // biome-ignore lint/performance/noImgElement: third-party hotel photos, no image proxy
          <img
            key={src}
            src={src}
            alt={i === 0 ? q.title : ""}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken((b) => [...b, src])}
            className="aspect-[16/10] w-full flex-none snap-start bg-side object-cover"
          />
        ))}
      </div>
      {q.tag && (
        <span className="absolute top-2.5 left-2.5 rounded-full bg-violet px-2.5 py-0.5 text-xs font-bold text-white">
          {q.tag}
        </span>
      )}
      {images.length > 1 && (
        <span className="absolute right-2.5 bottom-2.5 rounded-full bg-ink/80 px-2 py-0.5 text-[11px] font-semibold text-white">
          {images.length} photos
        </span>
      )}
    </div>
  );
}

/** One offer: what it is, why it's here, what it costs, and Choose. */
function Offer({ q, first, ctx }: { q: Quote; first: boolean; ctx: CardCtx }) {
  const [name, agent] = q.title.split(" · ");
  const r = q.rating;
  const hasPhotos = (q.images?.length ?? 0) > 0;
  return (
    <article
      data-enter
      className={`flex w-[85%] flex-none snap-start flex-col overflow-hidden rounded-[22px] border-2 bg-white sm:w-auto ${first ? "border-violet" : "border-transparent"}`}
    >
      <Photos q={q} />
      <div className="flex flex-1 flex-col gap-2 p-4">
        {!hasPhotos && q.tag && (
          <span className="self-start rounded-full bg-violet px-2.5 py-0.5 text-xs font-bold text-white">
            {q.tag}
          </span>
        )}
        <div className="flex flex-col gap-0.5">
          <span className="text-base leading-snug font-bold">{name}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-3">
            {r?.stars ? (
              <span className="flex items-center gap-0.5">
                <StarIcon size={12} className="text-butter-ink" /> {Math.round(r.stars)}-star
              </span>
            ) : null}
            {r?.score ? (
              <span>
                <span className="rounded-md bg-mint px-1.5 py-px font-bold text-mint-ink">
                  {r.score.toFixed(1)}
                </span>
                {r.reviews ? ` ${r.reviews.toLocaleString("en-IN")} reviews` : ""}
              </span>
            ) : null}
          </span>
        </div>
        {agent && (
          <span
            className="flex flex-wrap items-center gap-1.5 text-xs text-ink-3"
            title={q.promise}
          >
            by {agent}
            {q.agentEns && q.agentEnsStatus && (
              <EnsName name={q.agentEns} status={q.agentEnsStatus} />
            )}
            {q.sealed && <SealedBadge status={q.sealed} />}
            {q.model && (
              <span className="rounded-full bg-lavender px-2 py-px text-[11px] font-semibold text-lavender-ink">
                {q.model}
              </span>
            )}
            {q.agentRating && (
              <span title="Rated by the people who paid for its jobs, one rating per hire, on its public record on Hedera">
                {paidRating(q.agentRating)}
              </span>
            )}
          </span>
        )}
        {q.location && (
          <span className="flex items-start gap-1 text-xs text-ink-3">
            <PinIcon size={13} className="mt-px flex-none" /> {q.location}
          </span>
        )}
        {q.note && <p className="text-[13px] leading-relaxed text-ink-2">{q.note}</p>}
        {q.details?.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {q.details.map((d) => (
              <li
                key={d}
                className="rounded-full bg-side px-2.5 py-0.5 text-xs font-semibold text-ink-2"
              >
                {d}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-auto flex items-end justify-between gap-3 pt-2">
          <span className="flex min-w-0 flex-col">
            <span className="font-display text-2xl leading-tight font-extrabold">
              {q.itemTotal ? money(q.itemTotal, q.itemCurrency) : "—"}
            </span>
            {q.refundable && (
              <span className="self-start rounded-full bg-mint px-2 py-px text-xs font-bold text-mint-ink">
                Free cancellation
              </span>
            )}
            <span className="text-xs text-muted">
              {q.priceUnits ? "price + " : ""}agent fee{" "}
              <span className="font-mono">{usdc(q.feeUnits)} USDC</span>
              {q.priceUnits ? ", held in escrow" : ", on delivery"}
            </span>
            <span className="text-xs text-muted">
              Nothing is paid out until the work is done; you can undo at first.
            </span>
          </span>
          <button
            type="button"
            disabled={ctx.busy}
            onClick={() => ctx.onReply(q.reply)}
            className={`flex min-h-11 flex-none items-center justify-center rounded-[14px] px-4 text-[15px] font-bold whitespace-nowrap disabled:opacity-50 ${first ? "bg-violet text-white hover:bg-violet-dark" : "border-2 border-ink bg-white hover:bg-side"}`}
          >
            Choose
          </button>
        </div>
      </div>
    </article>
  );
}

/** Firm offers for one job, each picked for a reason; tapping one tells the concierge which. */
export function QuotesCard({ card, ctx }: { card: QuotesCardData; ctx: CardCtx }) {
  const scope = useRef<HTMLElement>(null);
  useEnter(scope, [], { enabled: useContext(FreshTurn) });
  return (
    <section ref={scope} aria-label={`${card.skill} offers`} className="flex flex-col gap-3">
      {card.auction && card.quotes.every((q) => q.bid) ? (
        <BidsList quotes={card.quotes} auction={card.auction} skill={card.skill} ctx={ctx} />
      ) : (
        <div className="flex flex-col gap-3 rounded-[28px] bg-lavender p-3 sm:p-[18px]">
          <span className="px-1 text-[13px] text-lavender-ink">
            <span className="font-display text-lg font-bold text-ink">Offers for {card.skill}</span>{" "}
            · {card.reason}
          </span>
          {/* A swipeable row on phones; rows of three on wider screens, however many offers. */}
          <div className="-mx-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 [scrollbar-width:none]">
            {card.quotes.map((q, i) => (
              <Offer key={q.key} q={q} first={i === 0} ctx={ctx} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
