/**
 * Ranking bids for a job, in one pure function a judge can read (docs/market-bids.md).
 *
 * Hard gates leave a bid out: its ENS name contradicts its key, it did not pass the market review,
 * its sealing key contradicts its ENS record, or it is above the buyer's own limit. Everything
 * else is a score out of 100, from four parts:
 *
 *   price   40  the lowest total price gets all of it; the rest in proportion (lowest / theirs)
 *   record  30  20 for jobs delivered against problems reported; 10 for ratings by paying buyers
 *   time    10  the fastest promised delivery gets all of it; no promise counts as middling
 *   trust   20  12 for an ENS name proven to be the agent; 8 for a verified sealing key
 *
 * Ties go to the lower price, then the longer record, then the agent's name, so the order is
 * always the same for the same bids.
 */

export const WEIGHTS = { price: 40, record: 30, time: 10, trust: 20 } as const;
/** An agent's record is worth little until it has delivered a few jobs: one is not "clean". */
export const CLEAN_AFTER = 3;

export interface BidInput {
  key: string; // the offer's id (an agent's address for a lookup)
  agent: string; // its name
  address: string;
  feeUnits: bigint;
  priceUnits?: bigint; // a price paid into the same escrow, on top of the fee
  delivered: number; // paid jobs delivered (for a lookup agent, paid answers)
  problems: number; // of its jobs, how many a paying buyer reported
  rating?: { average: number; count: number };
  etaMinutes?: number; // the delivery time it promised
  ens: "verified" | "mismatch" | "none";
  reviewed: boolean; // passed the market's review
  seal: "verified" | "unverified" | "mismatch" | "none"; // its sealing key, if it publishes one
}

export interface BidParts {
  price: number;
  record: number;
  time: number;
  trust: number;
}

export interface RankedBid {
  key: string;
  agent: string;
  address: string;
  totalUnits: bigint;
  rank: number | null; // null: left out
  score: number | null;
  parts: BidParts | null;
  winner: boolean;
  reason: string; // one plain line
  left?: string; // why it was left out
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const total = (b: BidInput) => b.feeUnits + (b.priceUnits ?? 0n);

/** A rating pulled towards 3 stars as if two more buyers had given 3: one 5-star can't win. */
const stars = (r?: { average: number; count: number }) =>
  r ? (r.average * r.count + 3 * 2) / (r.count + 2) : 3;

/** 0 to 20: (delivered + 1) / (delivered + 3 per problem + 2). New agents start at half. */
const reliability = (b: BidInput) => (20 * (b.delivered + 1)) / (b.delivered + 3 * b.problems + 2);

const recordPart = (b: BidInput) => reliability(b) + ((stars(b.rating) - 1) / 4) * 10;

/** Why a bid can't win at all, or null. */
export function gate(b: BidInput, maxUnits?: bigint): string | null {
  if (b.ens === "mismatch") return "its ENS name is not proven to be this agent";
  if (b.seal === "mismatch") return "its sealing key is not the one its ENS name commits to";
  if (!b.reviewed) return "it has not passed the market review";
  if (maxUnits !== undefined && total(b) > maxUnits) return "above your price limit";
  return null;
}

/** "Clean" means delivered jobs and none reported. */
const clean = (b: BidInput) => b.problems === 0 && b.delivered >= CLEAN_AFTER;

const pctMore = (a: bigint, b: bigint) => (b === 0n ? 0 : Math.round(Number(((a - b) * 100n) / b)));

/** How much lower `b` is than `a`, in percent of `a`. */
const pctLess = (a: bigint, b: bigint) => (a === 0n ? 0 : Math.round(Number(((a - b) * 100n) / a)));

function winnerReason(w: BidInput, field: BidInput[], single: boolean, cheapest: bigint) {
  if (single) return "The only bid.";
  const fastest = Math.min(...field.map((b) => b.etaMinutes ?? Number.POSITIVE_INFINITY));
  const notes: string[] = [];
  const isCheapest = total(w) === cheapest;
  if (isCheapest) notes.push("cheapest");
  if (clean(w)) notes.push("a clean record");
  else if (w.delivered > 0 && w.problems === 0) notes.push("a good record");
  if (w.etaMinutes !== undefined && w.etaMinutes === fastest) notes.push("fastest");
  if (w.ens === "verified" && notes.length < 2) notes.push("a verified name");
  const head = isCheapest
    ? "Cheapest"
    : `Best value despite costing ${pctMore(total(w), cheapest)}% more`;
  const rest = notes.filter((n) => n !== "cheapest");
  if (rest.length === 0) return `${head}.`;
  return `${head}${isCheapest ? " with " : ": "}${rest.slice(0, 2).join(" and ")}.`;
}

function loserReason(b: BidInput, bp: BidParts, w: BidInput, wp: BidParts) {
  const why: string[] = [];
  const diff = pctMore(total(b), total(w));
  if (diff >= 3) why.push(`${diff}% pricier`);
  else if (diff <= -3) why.push(`${pctLess(total(w), total(b))}% cheaper`);
  const rec = bp.record - wp.record;
  why.push(Math.abs(rec) < 2 ? "same record" : rec < 0 ? "weaker record" : "a better record");
  if (b.etaMinutes !== undefined && w.etaMinutes !== undefined && b.etaMinutes > w.etaMinutes)
    why.push("slower");
  if (b.ens !== "verified" && w.ens === "verified") why.push("name not verified");
  if (b.seal === "unverified" && w.seal === "verified") why.push("sealing key not verified");
  return `Lost: ${why.join(", ")}.`;
}

/**
 * Ranks the bids. `maxUnits` is the buyer's price limit (fee plus price in escrow, USDC units).
 * Bids left out come last, with their reason in `left`.
 */
export function rankBids(bids: BidInput[], maxUnits?: bigint): RankedBid[] {
  const gated = bids.map((b) => ({ b, left: gate(b, maxUnits) }));
  const field = gated.filter((g) => !g.left).map((g) => g.b);
  const cheapest =
    field.reduce<bigint | null>((m, b) => (m === null || total(b) < m ? total(b) : m), null) ?? 0n;
  const etas = field.flatMap((b) => (b.etaMinutes ? [b.etaMinutes] : []));
  const fastest = etas.length ? Math.min(...etas) : undefined;

  const parts = (b: BidInput): BidParts => ({
    price:
      total(b) === 0n
        ? WEIGHTS.price
        : round1((WEIGHTS.price * Number(cheapest)) / Number(total(b))),
    record: round1(recordPart(b)),
    // No promise is middling, so quoting a time never costs an agent against one that stays silent.
    time: round1(
      fastest === undefined
        ? WEIGHTS.time / 2
        : b.etaMinutes
          ? (WEIGHTS.time * fastest) / b.etaMinutes
          : WEIGHTS.time / 2,
    ),
    trust:
      (b.ens === "verified" ? 12 : 0) + (b.seal === "verified" ? 8 : b.seal === "none" ? 4 : 0),
  });
  const sum = (p: BidParts) => round1(p.price + p.record + p.time + p.trust);

  const scored = field
    .map((b) => ({ b, p: parts(b), score: sum(parts(b)) }))
    .sort(
      (x, y) =>
        y.score - x.score ||
        Number(total(x.b) - total(y.b)) ||
        y.b.delivered - x.b.delivered ||
        x.b.agent.localeCompare(y.b.agent) ||
        x.b.key.localeCompare(y.b.key),
    );
  const win = scored[0];
  const out: RankedBid[] = scored.map((s, i) => ({
    key: s.b.key,
    agent: s.b.agent,
    address: s.b.address,
    totalUnits: total(s.b),
    rank: i + 1,
    score: s.score,
    parts: s.p,
    winner: i === 0,
    reason:
      win && i === 0
        ? winnerReason(s.b, field, scored.length === 1, cheapest)
        : win
          ? loserReason(s.b, s.p, win.b, win.p)
          : "",
  }));
  for (const g of gated.filter((x) => x.left))
    out.push({
      key: g.b.key,
      agent: g.b.agent,
      address: g.b.address,
      totalUnits: total(g.b),
      rank: null,
      score: null,
      parts: null,
      winner: false,
      reason: `Left out: ${g.left}.`,
      left: g.left ?? undefined,
    });
  return out;
}
