import type { BooksRecord } from "@app/records";
import { usdc } from "./procure";
import { fromTopic } from "./research";

/**
 * Cost-plus pricing for Scout's own brief. It works out what the brief should cost to make (the
 * cheapest agent that passes its checks for each lookup the topic needs, plus its model calls,
 * judged from its own past jobs) and adds the margin it aims for, kept inside its range: never
 * below the floor, never above the fee on its listing. With no way to cost a brief, it charges the
 * listed fee. The buyer sees one price on the quote; the working goes on the books per job.
 */
export interface PriceRange {
  floorUnits: bigint;
  ceilingUnits: bigint; // the fee on its listing
  marginUnits: bigint; // what it aims to keep on a job
}

/** What two model calls cost it, until its own books say otherwise. */
export const DEFAULT_INFERENCE_UNITS = BigInt(1200);

export interface Pricing {
  record: NonNullable<BooksRecord["pricing"]>;
  description: string;
}

export function costPlus(expectedCostUnits: bigint, r: PriceRange): FeeAndCost {
  const wanted = expectedCostUnits + r.marginUnits;
  const feeUnits =
    wanted < r.floorUnits ? r.floorUnits : wanted > r.ceilingUnits ? r.ceilingUnits : wanted;
  return { feeUnits, expectedCostUnits };
}

export interface FeeAndCost {
  feeUnits: bigint;
  expectedCostUnits: bigint;
}

/** The working for the books: the fee, the expected costs, and what is left of the fee. */
export function pricingOf(q: { feeUnits: string; expectedCostUnits?: string }): Pricing {
  const fee = BigInt(q.feeUnits);
  const cost = BigInt(q.expectedCostUnits ?? "0");
  const margin = fee - cost;
  return {
    record: {
      feeUnits: fee.toString(),
      expectedCostUnits: cost.toString(),
      marginUnits: (margin < BigInt(0) ? BigInt(0) : margin).toString(),
    },
    description: `Priced this brief at ${usdc(fee)}: expected costs ${usdc(cost)}, margin ${margin < BigInt(0) ? "none" : usdc(margin)}`,
  };
}

/** The average model cost of its last jobs, from its own cost lines; the default before any. */
export function typicalInference(lines: BooksRecord[]): bigint {
  const byJob = new Map<string, { at: number; units: bigint }>();
  for (const l of lines) {
    if (l.kind !== "cost" || l.category !== "inference" || !l.job) continue;
    const j = byJob.get(l.job) ?? { at: 0, units: BigInt(0) };
    j.at = Math.max(j.at, l.at);
    j.units += BigInt(l.amountUnits);
    byJob.set(l.job, j);
  }
  const recent = [...byJob.values()].sort((a, b) => b.at - a.at).slice(0, 10);
  if (!recent.length) return DEFAULT_INFERENCE_UNITS;
  return recent.reduce((n, j) => n + j.units, BigInt(0)) / BigInt(recent.length);
}

/**
 * What a brief on this topic should cost to make: the lookups it names, each at the cheapest
 * eligible supplier's price (or the price in its settings), plus its model calls.
 */
export async function expectedCost(
  topic: string,
  d: {
    cheapest: (skill: string) => Promise<bigint | null>;
    fallback: (skill: string) => bigint;
    inferenceUnits: bigint;
  },
): Promise<bigint> {
  let total = d.inferenceUnits;
  for (const step of fromTopic(topic))
    total += (await d.cheapest(step.skill)) ?? d.fallback(step.skill);
  return total;
}
