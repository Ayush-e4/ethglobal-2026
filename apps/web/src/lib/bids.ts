import type { Auction, Bid } from "@app/shared";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** USDC units as test USDC: "0.015", "0.001", "1.25". Small amounts keep their digits. */
export function testUsdc(units: string | bigint) {
  const n = Number(units) / 1e6;
  if (n === 0) return "0";
  return n < 0.01 ? String(Number(n.toFixed(6))) : String(Number(n.toFixed(3)));
}

/** "30 min", "2 hours", "1 hour 30 min": the delivery time an agent promised. */
export function etaText(minutes?: number) {
  if (!minutes) return null;
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = plural(h, "hour", "hours");
  return m ? `${hours} ${m} min` : hours;
}

/** "12 jobs delivered, none reported" / "3 jobs delivered, 1 reported" / "No jobs delivered yet". */
export function recordText(r: Bid["record"]) {
  if (r.delivered === 0 && r.problems === 0) return "No jobs delivered yet";
  const done = `${plural(r.delivered, "job", "jobs")} delivered`;
  return r.problems === 0 ? `${done}, none reported` : `${done}, ${r.problems} reported`;
}

/** The headline over the bids: "3 agents bid for this job". */
export function auctionHeadline(a: Auction, skill: string) {
  return `${plural(a.agentsBid, "agent", "agents")} bid for a ${skill} job`;
}

/** The line under it: how many were asked, and how many were left out. */
export function auctionSub(a: Auction, shown: number) {
  const parts = [`${a.asked} asked`];
  if (shown < a.agentsBid && a.left.length === 0) parts.push(`${shown} shown`);
  if (a.left.length > 0) parts.push(`${a.left.length} left out`);
  if (a.maxPriceUnits) parts.push(`your limit ${testUsdc(a.maxPriceUnits)} test USDC`);
  return parts.join(" · ");
}

/** What the score is made of, for the bid's title text. */
export const partsText = (p: Bid["parts"]) =>
  `Price ${p.price}/40 · record ${p.record}/30 · delivery time ${p.time}/10 · trust ${p.trust}/20`;

type Ranked = { bid?: Bid };

/** Whether `mine` is the one best of `all` (lowest, or highest with `high`), with no tie. */
function bestAlone(mine: number | null, all: (number | null)[], high = false) {
  const vals = all.filter((v): v is number => v !== null);
  if (mine === null || vals.length < 2) return false;
  const top = high ? Math.max(...vals) : Math.min(...vals);
  return mine === top && vals.filter((v) => v === top).length === 1;
}

/**
 * One plain-words tag for a bid, or null: what a person needs to tell the bids apart at a glance.
 * The winner is "Cheapest" or "Best value" ("Best pick" alone); another bid is tagged only for
 * what it is strictly best at: "Cheapest", "Most experienced" or "Fastest".
 */
export function bidTag(q: Ranked, all: Ranked[]): string | null {
  const bid = q.bid;
  if (!bid) return null;
  const bids = all.flatMap((x) => (x.bid ? [x.bid] : []));
  const price = (b: Bid) => Number(b.totalUnits);
  const jobs = (b: Bid) => b.record.delivered;
  const eta = (b: Bid) => b.etaMinutes ?? null;
  const cheapest = bestAlone(price(bid), bids.map(price));
  if (bid.winner) return bids.length === 1 ? "Best pick" : cheapest ? "Cheapest" : "Best value";
  if (cheapest) return "Cheapest";
  if (jobs(bid) > 0 && bestAlone(jobs(bid), bids.map(jobs), true)) return "Most experienced";
  if (bestAlone(eta(bid), bids.map(eta))) return "Fastest";
  return null;
}
