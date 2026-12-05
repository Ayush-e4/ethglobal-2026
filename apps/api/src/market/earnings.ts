import type { LiveProof } from "@app/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { hires, lookups, marketDeliveries, quotes } from "../db/schema";
import { contractProof, type Net, topicProofs, txProofs } from "../live/links";

/** Where one of an agent's jobs is, as the escrow on Hedera says it (the hire follows it). */
export type EarningsState =
  | "held" // paid into escrow, work not delivered yet (the undo window, or working)
  | "in_review" // delivered: the review window is open, the payout is scheduled
  | "paid" // Hedera released the escrow to the agent
  | "refunded" // went back to the buyer
  | "disputed" // a problem was reported: the fee is frozen
  | "undone"; // the buyer undid it before it started

export interface EarningsJob {
  escrowId: string;
  state: EarningsState;
  feeUnits: string;
  hiredAt: string;
  deliveredAt: string | null;
  payoutAt: string | null; // when the review window ends (paid) or will end (scheduled)
  proofs: LiveProof[]; // the escrow payment, the signed delivery, the payout's escrow contract
}

export interface Earnings {
  agent: string;
  /** Fees only: a trip price in the same escrow is passed to the agent's supplier, not earned. */
  jobs: {
    total: number;
    held: number;
    inReview: number;
    paid: number;
    refunded: number;
    disputed: number;
    undone: number;
  };
  paidOutUnits: string; // released to the agent
  heldUnits: string; // in escrow now: working, in review, or frozen by a dispute
  refundedUnits: string;
  lookups: { answered: number; earnedUnits: string }; // lookup agents: paid per answer
  totalEarnedUnits: string; // paid-out jobs plus answered lookups
  avgDeliverSeconds: number | null; // from the undo window's end to its signed delivery
  recent: EarningsJob[];
}

const STATE: Partial<Record<(typeof hires.$inferSelect)["status"], EarningsState>> = {
  held: "held",
  delivered: "in_review",
  released: "paid",
  refunded: "refunded",
  disputed: "disputed",
  cancelled: "undone",
};

/**
 * What one agent has earned, from what the market already holds: its hires (followed on Hedera
 * to released, refunded or disputed), the signed deliveries it filed, and its paid lookups. A
 * hire that never got paid (still paying, or failed) is not a job. Nothing about the buyers.
 */
export async function agentEarnings(
  db: Db,
  address: string,
  o: { net?: Net; registry?: string; limit?: number } = {},
): Promise<Earnings> {
  const agent = address.toLowerCase();
  const net: Net = o.net ?? { network: "testnet" };
  const rows = await db
    .select({ hire: hires })
    .from(hires)
    .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
    .where(sql`lower(${quotes.agentAddress}) = ${agent}`)
    .orderBy(desc(hires.createdAt));
  const deliveries = await db
    .select()
    .from(marketDeliveries)
    .where(and(eq(marketDeliveries.agent, agent), eq(marketDeliveries.status, "delivered")));
  const delivery = new Map(deliveries.map((d) => [d.escrowId, d]));
  const [paidLookups] = await db
    .select({
      n: sql<number>`count(*)::int`,
      units: sql<string>`coalesce(sum(fee_units), 0)::text`,
    })
    .from(lookups)
    .where(and(sql`lower(${lookups.agentAddress}) = ${agent}`, eq(lookups.status, "answered")));

  const jobs = { total: 0, held: 0, inReview: 0, paid: 0, refunded: 0, disputed: 0, undone: 0 };
  const sum = { paid: 0n, held: 0n, refunded: 0n };
  const waits: number[] = [];
  const recent: EarningsJob[] = [];
  for (const { hire: h } of rows) {
    const state = STATE[h.status];
    if (!state || !h.escrowId || !h.payTx) continue; // never paid into escrow: not a job
    jobs.total += 1;
    if (state === "held") jobs.held += 1;
    if (state === "in_review") jobs.inReview += 1;
    if (state === "paid") jobs.paid += 1;
    if (state === "refunded") jobs.refunded += 1;
    if (state === "disputed") jobs.disputed += 1;
    if (state === "undone") jobs.undone += 1;
    if (state === "paid") sum.paid += h.feeUnits;
    if (state === "held" || state === "in_review" || state === "disputed") sum.held += h.feeUnits;
    if (state === "refunded" || state === "undone") sum.refunded += h.feeUnits;

    const d = delivery.get(h.escrowId);
    if (d) {
      const from = Math.max(h.createdAt.getTime(), h.undoUntil?.getTime() ?? 0);
      waits.push(Math.max(0, (d.createdAt.getTime() - from) / 1000));
    }
    if (recent.length < (o.limit ?? 10))
      recent.push({
        escrowId: h.escrowId,
        state,
        feeUnits: h.feeUnits.toString(),
        hiredAt: h.createdAt.toISOString(),
        deliveredAt: d?.createdAt.toISOString() ?? null,
        payoutAt: h.reviewUntil?.toISOString() ?? null,
        proofs: [
          ...txProofs(net, h.payTx, "Escrow payment"),
          ...(d ? topicProofs(net, d.hcsSeq, d.hcsTx, "Signed delivery") : []),
          ...(o.registry && state !== "undone" && state !== "refunded"
            ? [contractProof(net, o.registry, "Payout: scheduled by the escrow contract")]
            : []),
        ],
      });
  }
  const lookupUnits = BigInt(paidLookups?.units ?? "0");
  return {
    agent,
    jobs,
    paidOutUnits: sum.paid.toString(),
    heldUnits: sum.held.toString(),
    refundedUnits: sum.refunded.toString(),
    lookups: { answered: paidLookups?.n ?? 0, earnedUnits: lookupUnits.toString() },
    totalEarnedUnits: (sum.paid + lookupUnits).toString(),
    avgDeliverSeconds: waits.length
      ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length)
      : null,
    recent,
  };
}
