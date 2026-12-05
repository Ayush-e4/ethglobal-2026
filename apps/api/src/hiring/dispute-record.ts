import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { type Hire, marketDisputes, quotes, users } from "../db/schema";
import type { RecordPublisher } from "../records/publisher";
import type { DisputeHook, DisputeReason } from "./disputes";

/**
 * Disputes on the agent's record: filed, then how they ended. Kept in Postgres (the market counts
 * them per agent, so a buyer's report warns every buyer after them) and put on the market's
 * public topic. Only the buyer who paid for the hire can report it (disputes.ts checks), and a
 * throwaway demo account's report doesn't count: anyone is refunded, but only a real account
 * can move an agent's public record.
 */
export function disputeRecords(db: Db, pub: RecordPublisher) {
  const reasons = new Map<string, DisputeReason>(); // hire → why it was reported
  const record = async (hire: Hire, reason: DisputeReason, outcome: "open" | "refunded") => {
    if (!hire.escrowId || hire.demo) return;
    const [buyer] = await db.select().from(users).where(eq(users.id, hire.userId));
    if (!buyer || buyer.isDemo) return;
    const [q] = await db
      .select({ agent: quotes.agentAddress })
      .from(quotes)
      .where(eq(quotes.key, hire.quoteKey));
    if (!q) return;
    const agent = q.agent.toLowerCase();
    const row = { reason, outcome, updatedAt: new Date() };
    await db
      .insert(marketDisputes)
      .values({ hireId: hire.id, agent, escrowId: hire.escrowId, ...row })
      .onConflictDoUpdate({ target: marketDisputes.hireId, set: row });
    void pub.publish({ type: "dispute", agent, job: hire.escrowId, reason, outcome }, (at) =>
      db
        .update(marketDisputes)
        .set({ hcsSeq: at.seq, hcsTx: at.tx })
        .where(eq(marketDisputes.hireId, hire.id)),
    );
  };
  const onDispute: DisputeHook = async (hire, reason, outcome) => {
    reasons.set(hire.id, reason);
    await record(hire, reason, outcome);
  };
  return {
    onDispute,
    onSettled: (hire: Hire) => record(hire, reasons.get(hire.id) ?? "other", "refunded"),
  };
}
