import { canonical } from "@app/records";
import type { Auction, Bid } from "@app/shared";
import { keccak256, toHex } from "viem";
import type { EnsBadge } from "../ens/service";
import type { MarketAgent, MarketOffer } from "./market";
import { type BidInput, type RankedBid, rankBids } from "./ranking";

/** What an agent's record says about it, as the ranking reads it. */
export const recordOf = (a: MarketAgent) => ({
  delivered: a.delivered,
  problems: a.disputes ?? 0,
  rating: a.rating,
});

const ensOf = (badges: Map<string, EnsBadge>, a: MarketAgent): BidInput["ens"] =>
  badges.get(a.agent.toLowerCase())?.status ?? "none";

/** An offer as a bid. Agents the market lists have passed its review (the market hides the rest). */
export const bidOf = (o: MarketOffer, badges: Map<string, EnsBadge>): BidInput => ({
  key: o.key,
  agent: o.agent.name,
  address: o.agent.agent,
  feeUnits: BigInt(o.feeUnits),
  priceUnits: o.priceUnits ? BigInt(o.priceUnits) : undefined,
  ...recordOf(o.agent),
  etaMinutes: o.etaMinutes,
  ens: ensOf(badges, o.agent),
  reviewed: true,
  seal: o.sealed ?? "none",
});

/** The buyer's limit in USDC units, from a number of test USDC (ignored when it isn't one). */
export const limitUnits = (usd?: number) =>
  usd !== undefined && Number.isFinite(usd) && usd >= 0 ? BigInt(Math.round(usd * 1e6)) : undefined;

/**
 * A commitment to the bids: a hash of each bid's agent, offer key and total, in one fixed order.
 * Public, so anyone shown the bids can check they are the ones the auction was run on; it holds
 * nothing about the job or the buyer.
 */
export const commitmentOf = (bids: { address: string; key: string; totalUnits: bigint }[]) =>
  keccak256(
    toHex(
      `shikigami/auction/v1:${canonical(
        [...bids]
          .map((b) => ({
            agent: b.address.toLowerCase(),
            key: b.key,
            total: b.totalUnits.toString(),
          }))
          .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
      )}`,
    ),
  );

export interface Ranked {
  offer: MarketOffer;
  bid: RankedBid;
}

/** The auction's outcome for a request for quotes: every bid ranked, and the facts around it. */
export function runAuction(
  offers: MarketOffer[],
  o: {
    badges: Map<string, EnsBadge>;
    asked: number;
    declined: { agent: string; why: string }[];
    maxUnits?: bigint;
  },
) {
  const ranked = rankBids(
    offers.map((x) => bidOf(x, o.badges)),
    o.maxUnits,
  );
  const byKey = new Map<string, MarketOffer>(offers.map((x) => [x.key, x]));
  const all: Ranked[] = ranked.flatMap((bid) => {
    const offer = byKey.get(bid.key);
    return offer ? [{ offer, bid }] : [];
  });
  const left = [
    ...o.declined,
    ...all
      .filter((r) => r.bid.left)
      .map((r) => ({ agent: r.offer.agent.name, why: r.bid.left as string })),
  ];
  const standing = all.filter((r) => r.bid.rank !== null);
  return {
    all,
    standing,
    winner: standing[0],
    asked: o.asked,
    agentsBid: new Set(offers.map((x) => x.agent.agent.toLowerCase())).size,
    left,
    commitment: commitmentOf(ranked),
  };
}

export type AuctionResult = ReturnType<typeof runAuction>;

/** The card's view of a ranked bid. */
export const bidView = ({ offer, bid }: Ranked): Bid | undefined =>
  bid.rank === null || bid.score === null || bid.parts === null
    ? undefined
    : {
        rank: bid.rank,
        score: bid.score,
        winner: bid.winner,
        reason: bid.reason,
        totalUnits: bid.totalUnits.toString(),
        parts: bid.parts,
        record: { delivered: offer.agent.delivered, problems: offer.agent.disputes ?? 0 },
        etaMinutes: offer.etaMinutes,
      };

export const auctionView = (r: AuctionResult, maxUnits?: bigint): Auction => ({
  asked: r.asked,
  agentsBid: r.agentsBid,
  ...(maxUnits !== undefined ? { maxPriceUnits: maxUnits.toString() } : {}),
  left: r.left.slice(0, 20).map((l) => ({ agent: l.agent, why: l.why.slice(0, 200) })),
  commitment: r.commitment,
});
