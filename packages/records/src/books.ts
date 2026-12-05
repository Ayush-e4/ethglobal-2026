import type { LocalAccount } from "viem";
import type { BooksRecord } from "./schemas";
import { recordSigner, signRecord } from "./sign";

/**
 * An agent's public books. Every revenue and cost line is a `books` record signed by the agent's
 * key and written to its own HCS topic as `{ v: 1, type: "books", record, sig }`; the totals are
 * only ever computed from those lines, by anyone, with the code below.
 */

/** Luna's price, in USDC units per token: $0.10 / $0.01 cached / $0.50 per million tokens. */
export const LUNA_PRICE = { inputPerM: 0.1, cachedPerM: 0.01, outputPerM: 0.5 } as const;

/**
 * What a model call cost, in USDC units (1 unit = $0.000001), rounded up so costs are never
 * understated. $/M tokens equals units per token, so units = tokens × price.
 */
export function inferenceCostUnits(u: {
  inputTokens: number; // not counting cached
  cachedInputTokens: number;
  outputTokens: number;
}): bigint {
  // Prices in hundredths of a unit per token (0.10 → 10, 0.01 → 1, 0.50 → 50): all integers.
  const hundredths =
    BigInt(u.inputTokens) * BigInt(Math.round(LUNA_PRICE.inputPerM * 100)) +
    BigInt(u.cachedInputTokens) * BigInt(Math.round(LUNA_PRICE.cachedPerM * 100)) +
    BigInt(u.outputTokens) * BigInt(Math.round(LUNA_PRICE.outputPerM * 100));
  return (hundredths + BigInt(99)) / BigInt(100);
}

/** What goes on the topic for one line. */
export const booksMessage = (record: BooksRecord, signature: string) => ({
  v: 1,
  type: "books",
  record,
  sig: signature,
});

export async function signBooksLine(account: LocalAccount, line: Omit<BooksRecord, "agent">) {
  return signRecord(account, "books", { ...line, agent: account.address });
}

/** A line read back from the topic, if it is the agent's own and signed. Null otherwise. */
export async function booksLineFrom(
  message: unknown,
  agent: string,
  schema: { safeParse(v: unknown): { success: boolean; data?: unknown } },
): Promise<BooksRecord | null> {
  if (!message || typeof message !== "object") return null;
  const m = message as { type?: unknown; record?: unknown; sig?: unknown };
  if (m.type !== "books" || typeof m.sig !== "string") return null;
  const parsed = schema.safeParse(m.record);
  if (!parsed.success) return null;
  const record = parsed.data as BooksRecord;
  if (record.agent.toLowerCase() !== agent.toLowerCase()) return null;
  const signer = await recordSigner("books", m.record, m.sig);
  return signer === agent.toLowerCase() ? record : null;
}

export interface JobBooks {
  job: string | null; // null: costs not tied to a hire
  revenueUnits: string;
  costUnits: string;
  marginUnits: string; // can be negative
}

export interface Books {
  revenueUnits: string;
  costUnits: string;
  marginUnits: string;
  marginPercent: number | null; // of revenue; null before any revenue
  costByCategory: { agent: string; inference: string; refund: string };
  hires: number; // jobs with revenue
  jobs: JobBooks[]; // newest first
}

/** Totals per job and overall, from the lines. A line id counts once. */
export function summarize(lines: BooksRecord[]): Books {
  const seen = new Set<string>();
  const jobs = new Map<string, { job: string | null; rev: bigint; cost: bigint; at: number }>();
  const byCat = { agent: BigInt(0), inference: BigInt(0), refund: BigInt(0) };
  let revenue = BigInt(0);
  let cost = BigInt(0);
  for (const l of lines) {
    if (seen.has(l.id)) continue;
    seen.add(l.id);
    if (l.kind === "decision") continue; // not money
    const amount = BigInt(l.amountUnits);
    const key = l.job ?? "none";
    const j = jobs.get(key) ?? { job: l.job ?? null, rev: BigInt(0), cost: BigInt(0), at: 0 };
    j.at = Math.max(j.at, l.at);
    if (l.kind === "revenue") {
      j.rev += amount;
      revenue += amount;
    } else {
      // A credit is money back from an agent Scout paid: it reverses that cost.
      const sign = l.kind === "credit" ? BigInt(-1) : BigInt(1);
      j.cost += sign * amount;
      cost += sign * amount;
      if (l.category !== "hire") byCat[l.category] += sign * amount;
    }
    jobs.set(key, j);
  }
  const margin = revenue - cost;
  return {
    revenueUnits: revenue.toString(),
    costUnits: cost.toString(),
    marginUnits: margin.toString(),
    marginPercent:
      revenue > BigInt(0) ? Math.round(Number((margin * BigInt(1000)) / revenue)) / 10 : null,
    costByCategory: {
      agent: byCat.agent.toString(),
      inference: byCat.inference.toString(),
      refund: byCat.refund.toString(),
    },
    hires: [...jobs.values()].filter((j) => j.rev > BigInt(0)).length,
    jobs: [...jobs.values()]
      .sort((a, b) => b.at - a.at)
      .map((j) => ({
        job: j.job,
        revenueUnits: j.rev.toString(),
        costUnits: j.cost.toString(),
        marginUnits: (j.rev - j.cost).toString(),
      })),
  };
}
