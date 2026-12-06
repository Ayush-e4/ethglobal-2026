import type { Auction, Card } from "@app/shared";
import { paidRating } from "@/lib/api";
import { auctionSub, etaText, partsText, recordText, testUsdc } from "@/lib/bids";
import { EnsName } from "../market/EnsName";
import { SealedBadge } from "../SealedBadge";
import { Details, Fact } from "./Details";

type Quote = Extract<Card, { type: "quotes" }>["quotes"][number];

/**
 * Everything behind the bids, for whoever opens it: each bid's verified name, record, promised
 * time, the ranking's own reason and score, the escrow terms, who was left out, and how bids rank.
 */
export function BidDetails({ quotes, auction }: { quotes: Quote[]; auction: Auction }) {
  return (
    <Details>
      <p className="font-semibold text-ink-2">{auctionSub(auction, quotes.length)}</p>
      {quotes.map((q) => {
        const bid = q.bid;
        if (!bid) return null;
        const [title, agent] = q.title.split(" · ");
        const eta = etaText(bid.etaMinutes);
        return (
          <section
            key={q.key}
            aria-label={agent ?? title}
            className="flex flex-col gap-1 border-t border-line pt-3 first-of-type:border-0 first-of-type:pt-0"
          >
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-ink">
                {bid.rank}. {agent ?? title}
              </span>
              {q.agentEns && q.agentEnsStatus && (
                <EnsName name={q.agentEns} status={q.agentEnsStatus} />
              )}
              {q.sealed && <SealedBadge status={q.sealed} />}
            </span>
            {agent && <Fact label="Offer">{title}</Fact>}
            {q.note && <Fact label="Task">{q.note}</Fact>}
            <Fact label="Record">
              {recordText(bid.record)}
              {q.agentRating ? ` · ${paidRating(q.agentRating)}` : ""}
            </Fact>
            <Fact label="Delivery">{eta ? `in ${eta}` : "no time promised"}</Fact>
            <Fact label="Why">{bid.reason}</Fact>
            <Fact label="Score">
              {bid.score}/100 ({partsText(bid.parts)})
            </Fact>
            <Fact label="Payment">
              {q.priceUnits
                ? `fee ${testUsdc(q.feeUnits)} + price ${testUsdc(q.priceUnits)} test USDC, held in escrow on Hedera until delivery`
                : `${testUsdc(bid.totalUnits)} test USDC, held in escrow on Hedera until delivery`}
            </Fact>
          </section>
        );
      })}
      {auction.left.length > 0 && (
        <section aria-label="Left out" className="flex flex-col gap-1 border-t border-line pt-3">
          <span className="font-bold text-ink">Left out ({auction.left.length})</span>
          <ul className="flex flex-col gap-1">
            {auction.left.map((l) => (
              <li key={`${l.agent}:${l.why}`}>
                <span className="font-semibold text-ink">{l.agent}</span>: {l.why}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="border-t border-line pt-3">
        <span className="font-bold text-ink">How bids rank.</span> Each bid scores out of 100: price
        40, record 30, trust 20, delivery time 10. Trust is a verified ENS name and a sealing key
        that name confirms. A bid whose name does not match its key is left out. Nothing is paid
        until you choose; then the money waits in escrow on Hedera until the work is delivered.
      </p>
    </Details>
  );
}
