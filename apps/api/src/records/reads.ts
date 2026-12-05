import { and, avg, count, eq, isNotNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { lookups } from "../db/lookup-schema";
import {
  marketAgents,
  marketDeliveries,
  marketDisputes,
  marketListings,
  marketRatings,
} from "../db/schema";

const byAgent = <T>(rows: { agent: string; value: T }[]) =>
  new Map(rows.map((r) => [r.agent.toLowerCase(), r.value]));

/**
 * The market as Postgres has it: each agent's newest signed listing, and its record (paid jobs
 * it delivered, ratings from the people who paid for them, problems buyers reported).
 */
export function marketReads(db: Db) {
  return {
    /** The listed agents (one skill's, or all), with where their listing is on the topic. */
    agents: (skill?: string) =>
      db
        .select({
          agent: marketAgents,
          hcsSeq: marketListings.hcsSeq,
          hcsTx: marketListings.hcsTx,
          payload: marketListings.payload, // as signed: the ENS name it claims is in it
        })
        .from(marketAgents)
        .innerJoin(marketListings, eq(marketListings.id, marketAgents.listingId))
        .where(skill ? eq(marketAgents.skill, skill) : undefined),

    /**
     * Paid jobs each agent delivered: by its own signed records, and for a lookup agent also the
     * answers the app paid it for directly (a Hedera payment each, kept in `lookups`). An
     * escrowed lookup is in its signed records only, a direct one only in `lookups`: no overlap.
     */
    async delivered(): Promise<Map<string, number>> {
      const [signed, direct] = await Promise.all([
        db
          .select({ agent: marketDeliveries.agent, value: count() })
          .from(marketDeliveries)
          .where(eq(marketDeliveries.status, "delivered"))
          .groupBy(marketDeliveries.agent),
        db
          .select({ agent: lookups.agentAddress, value: count() })
          .from(lookups)
          .where(and(eq(lookups.status, "answered"), isNotNull(lookups.payTx)))
          .groupBy(lookups.agentAddress),
      ]);
      const total = byAgent(signed);
      for (const [agent, n] of byAgent(direct)) total.set(agent, (total.get(agent) ?? 0) + n);
      return total;
    },

    /** Each agent's ratings: one per paid hire it delivered. */
    async ratings(): Promise<Map<string, { average: number; count: number }>> {
      const rows = await db
        .select({ agent: marketRatings.agent, n: count(), mean: avg(marketRatings.score) })
        .from(marketRatings)
        .groupBy(marketRatings.agent);
      return byAgent(
        rows.map((r) => ({ agent: r.agent, value: { average: Number(r.mean), count: r.n } })),
      );
    },

    /** How many of each agent's jobs a paying buyer reported. */
    async disputes(): Promise<Map<string, number>> {
      const rows = await db
        .select({ agent: marketDisputes.agent, value: count() })
        .from(marketDisputes)
        .groupBy(marketDisputes.agent);
      return byAgent(rows);
    },

    /** The listing an agent signed, as signed: anyone can check it against the topic's digest. */
    async signedListing(agent: string) {
      const [row] = await db
        .select({
          record: marketListings.payload,
          signature: marketListings.signature,
          digest: marketListings.digest,
          hcsSeq: marketListings.hcsSeq,
          hcsTx: marketListings.hcsTx,
        })
        .from(marketAgents)
        .innerJoin(marketListings, eq(marketListings.id, marketAgents.listingId))
        .where(eq(marketAgents.address, agent.toLowerCase()));
      return row ?? null;
    },
  };
}

export type MarketReads = ReturnType<typeof marketReads>;
