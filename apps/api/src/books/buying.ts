import type { JobBooks } from "@app/records";
import type { BooksLine } from "./reader";

/** One time Scout shopped for a supplier: who it asked, what each quoted, and who it chose. */
export interface BuyingDecision {
  id: string;
  at: number;
  job: string | null;
  skill: string;
  description: string;
  asked: { name: string; priceUnits: string; eligible: boolean; note: string | null }[];
  chosen: { name: string; priceUnits: string } | null;
  savedUnits: string;
  hashscan: string;
}

/** What it charged for one job and expected to spend, next to what the job actually earned. */
export interface PricedJob {
  job: string | null;
  at: number;
  feeUnits: string;
  expectedCostUnits: string;
  expectedMarginUnits: string;
  /** From the money lines of the job; null until the job's fee has been booked as revenue. */
  actual: { revenueUnits: string; costUnits: string; marginUnits: string } | null;
}

export interface Buying {
  decisions: BuyingDecision[]; // newest first
  decisionCount: number;
  savedUnits: string; // over every decision
  pricedJobs: PricedJob[]; // newest first
}

const RECENT = 20;

/**
 * How an agent buys, read from its own signed decision lines: procurement decisions (who it asked,
 * what it saved) and the pricing of each job. Lines of other kinds, and decisions with neither
 * field (the plain "Hired X" lines), are not part of it. `hashscan` is a link to the line itself.
 */
export function buying(
  lines: BooksLine[],
  jobs: JobBooks[],
  link: (l: BooksLine) => string,
): Buying {
  const newest = [...lines].reverse();
  const procured = newest.filter((l) => l.record.kind === "decision" && l.record.procurement);
  const saved = procured.reduce(
    (n, l) => n + BigInt(l.record.procurement?.savedUnits ?? "0"),
    BigInt(0),
  );
  const byJob = new Map(jobs.map((j) => [j.job, j]));
  return {
    decisions: procured.slice(0, RECENT).flatMap((l) => {
      const p = l.record.procurement;
      if (!p) return [];
      return [
        {
          id: l.record.id,
          at: l.record.at,
          job: l.record.job ?? null,
          skill: p.skill,
          description: l.record.description,
          asked: p.asked.map((a) => ({
            name: a.name,
            priceUnits: a.priceUnits,
            eligible: a.eligible,
            note: a.note ?? null,
          })),
          chosen: p.chosen ? { name: p.chosen.name, priceUnits: p.chosen.priceUnits } : null,
          savedUnits: p.savedUnits,
          hashscan: link(l),
        },
      ];
    }),
    decisionCount: procured.length,
    savedUnits: saved.toString(),
    pricedJobs: newest
      .filter((l) => l.record.kind === "decision" && l.record.pricing)
      .slice(0, RECENT)
      .flatMap((l) => {
        const p = l.record.pricing;
        if (!p) return [];
        const j = byJob.get(l.record.job ?? null);
        const margin = BigInt(p.feeUnits) - BigInt(p.expectedCostUnits);
        return [
          {
            job: l.record.job ?? null,
            at: l.record.at,
            feeUnits: p.feeUnits,
            expectedCostUnits: p.expectedCostUnits,
            expectedMarginUnits: (margin < BigInt(0) ? BigInt(0) : margin).toString(),
            actual:
              j && BigInt(j.revenueUnits) > BigInt(0)
                ? {
                    revenueUnits: j.revenueUnits,
                    costUnits: j.costUnits,
                    marginUnits: j.marginUnits,
                  }
                : null,
          },
        ];
      }),
  };
}
