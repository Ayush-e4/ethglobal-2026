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
