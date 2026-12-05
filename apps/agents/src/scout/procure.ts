import type { Hire } from "./config";
import type { Verdict } from "./trust";

/**
 * Choosing a supplier. Scout asks every agent that sells a skill for its price, drops the ones it
 * would not hire, and takes the cheapest of the rest. The rule is short on purpose, so anyone can
 * read why an agent was chosen:
 *
 *   1. an agent that fails Scout's record checks (trust.ts) is out;
 *   2. so is one with a record below the bar (too many reported problems, a low rating);
 *   3. so is one that has no price, or a price over what Scout may pay for one lookup;
 *   4. of the rest, the cheapest wins; a tie goes to the better record (fewer problems per
 *      delivery, then the higher rating, then more deliveries), then to the name, so it is stable.
 *
 * "Saved" is the dearest eligible quote minus the chosen one: what Scout would have paid had it
 * taken the most expensive agent that passed its checks. Pure: no network, no clock.
 */

/** An agent that sells the skill, with what Scout knows of it. */
export interface Candidate {
  hire: Hire; // feeUnits is the price it is asked at
  address: string;
  verdict: Verdict; // from trust.ts: its record checks
  record: {
    delivered: number;
    disputes: number;
    rating: { average: number; count: number } | null;
  };
  /** Set when the price came from the agent's live terms, not its listing. */
  live?: boolean;
}

export interface Bar {
  maxProblemRate: number; // reported problems per delivery, once it has any record
  minRating: number; // average stars, once at least `ratedBy` buyers rated it
  ratedBy: number;
  maxPriceUnits: bigint; // the most Scout may pay for one lookup
}

/** Stricter than the checks in trust.ts: those keep a bad agent out, this picks among good ones. */
export const BAR: Bar = {
  maxProblemRate: 0.1,
  minRating: 3.5,
  ratedBy: 3,
  maxPriceUnits: BigInt(10_000), // Scout's mandate: 0.01 USDC a payment
};

export interface Asked {
  c: Candidate;
  priceUnits: bigint;
  eligible: boolean;
  note?: string;
}

export interface Procurement {
  skill: string;
  asked: Asked[];
  chosen: Candidate | null;
  savedUnits: bigint;
  /** One plain sentence for the books. */
  summary: string;
}

const problemRate = (c: Candidate) => c.record.disputes / Math.max(1, c.record.delivered);

/** Why this agent is out, or null if it can be hired. */
export function ineligible(c: Candidate, bar: Bar = BAR): string | null {
  if (!c.verdict.ok) return c.verdict.reason;
  const { record: r, hire } = c;
  if (r.disputes > 1 && problemRate(c) > bar.maxProblemRate)
    return `${r.disputes} problems reported against ${r.delivered} delivered`;
  if (r.rating && r.rating.count >= bar.ratedBy && r.rating.average < bar.minRating)
    return `rated only ${r.rating.average.toFixed(1)} by ${r.rating.count} buyers`;
  if (hire.feeUnits <= BigInt(0)) return "no price";
  if (hire.feeUnits > bar.maxPriceUnits) return "over Scout's limit for one lookup";
  return null;
}

/** Cheapest first; the better record breaks a tie; the name breaks any that is left. */
function better(a: Candidate, b: Candidate): number {
  if (a.hire.feeUnits !== b.hire.feeUnits) return a.hire.feeUnits < b.hire.feeUnits ? -1 : 1;
  const byProblems = problemRate(a) - problemRate(b);
  if (byProblems) return byProblems;
  const byRating = (b.record.rating?.average ?? 0) - (a.record.rating?.average ?? 0);
  if (byRating) return byRating;
  const byDelivered = b.record.delivered - a.record.delivered;
  if (byDelivered) return byDelivered;
  return a.hire.name < b.hire.name ? -1 : a.hire.name > b.hire.name ? 1 : 0;
}

/** "0.0015": USDC, trailing zeros trimmed. */
export const usdc = (units: bigint) => {
  const s = (Number(units) / 1e6).toFixed(6).replace(/0+$/, "");
  return s.endsWith(".") ? `${s}0` : s;
};

export function procure(skill: string, candidates: Candidate[], bar: Bar = BAR): Procurement {
  const asked: Asked[] = candidates.map((c) => {
    const why = ineligible(c, bar);
    return { c, priceUnits: c.hire.feeUnits, eligible: !why, ...(why ? { note: why } : {}) };
  });
  const ok = asked.filter((a) => a.eligible).sort((a, b) => better(a.c, b.c));
  const chosen = ok[0]?.c ?? null;
  const dearest = ok.reduce((m, a) => (a.priceUnits > m ? a.priceUnits : m), BigInt(0));
  const savedUnits = chosen ? dearest - chosen.hire.feeUnits : BigInt(0);
  const quotes = asked.map((a) => `${a.c.hire.name} ${usdc(a.priceUnits)}`).join(", ");
  const head = `Asked ${asked.length} agent${asked.length === 1 ? "" : "s"} for ${skill}: ${quotes}.`;
  const summary = chosen
    ? `${head} Chose ${chosen.hire.name}: ${why(chosen, ok)}.${savedUnits > BigInt(0) ? ` Saved ${usdc(savedUnits)}.` : ""}`
    : `${head} None could be hired: ${asked.map((a) => `${a.c.hire.name} ${a.note}`).join("; ")}.`;
  return { skill, asked, chosen, savedUnits, summary };
}

/** Why it won, in a few words. */
function why(chosen: Candidate, ok: Asked[]): string {
  if (ok.length === 1) return "the only one that passed its checks";
  const tied = ok.some((a) => a.c !== chosen && a.priceUnits === chosen.hire.feeUnits);
  return tied ? "same price, better record" : "cheapest with a clean record";
}
