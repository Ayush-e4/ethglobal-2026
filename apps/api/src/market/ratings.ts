import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { type Hire, hires, type MarketRating, marketRatings, quotes } from "../db/schema";
import type { RecordPublisher } from "../records/publisher";
import type { Erc8004Market } from "./identity";

/** A hire can be rated once its agent did the job. */
export const rateable = (h: Pick<Hire, "status">) =>
  h.status === "delivered" || h.status === "released";

/**
 * Ratings of agents, from the people who paid for their jobs: one per delivered hire, by the
 * account that paid for it (rating it again replaces it). Kept in Postgres, put on the market's
 * public topic on Hedera (agent, job and score only: never who), and sent as ERC-8004 feedback
 * from our concierge, the client that hired the agent.
 */
export function hireRatings(
  db: Db,
  o: {
    pub: RecordPublisher;
    alsoTo?: Erc8004Market["feedback"]; // ERC-8004 feedback on Hedera: its transaction, or null
  },
) {
  /** The user's hire, with the address and endpoint of the agent that did it. */
  async function hireOf(userId: string, hireId: string) {
    const [row] = await db
      .select({ hire: hires, agent: quotes.agentAddress, endpoint: quotes.endpoint })
      .from(hires)
      .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
      .where(and(eq(hires.id, hireId), eq(hires.userId, userId)));
    return row ? { ...row.hire, agent: row.agent.toLowerCase(), endpoint: row.endpoint } : null;
  }

  /** Rates a hire's agent. Returns what's wrong, or undefined when it's saved. */
  async function rate(userId: string, hireId: string, score: number): Promise<string | undefined> {
    const hire = await hireOf(userId, hireId).catch(() => null);
    if (!hire || !rateable(hire) || !hire.escrowId) return "that job can't be rated";
    if (!Number.isInteger(score) || score < 1 || score > 5) return "a rating is 1 to 5";
    const row = { score, hcsSeq: null, hcsTx: null, erc8004Tx: null, updatedAt: new Date() };
    await db
      .insert(marketRatings)
      .values({ hireId, userId, agent: hire.agent, escrowId: hire.escrowId, ...row })
      .onConflictDoUpdate({ target: marketRatings.hireId, set: row });
    const mine = eq(marketRatings.hireId, hireId);
    // Public, in the background: the topic first, then ERC-8004 pointing at it.
    void o.pub
      .publish({ type: "rating", agent: hire.agent, job: hire.escrowId, score }, (at) =>
        db.update(marketRatings).set({ hcsSeq: at.seq, hcsTx: at.tx }).where(mine),
      )
      .then((at) =>
        o.alsoTo?.({
          agent: hire.agent,
          endpoint: hire.endpoint,
          score,
          job: hire.escrowId as string,
          recordUrl: at ? (o.pub.link(at.seq, at.tx)?.hashscan ?? null) : null,
        }),
      )
      .then((tx) => tx && db.update(marketRatings).set({ erc8004Tx: tx }).where(mine))
      .catch(() => {});
    return undefined;
  }

  return {
    hireOf,
    rate,
    /** This hire's rating, if it has one. */
    async mine(hireId: string): Promise<MarketRating | null> {
      const [r] = await db.select().from(marketRatings).where(eq(marketRatings.hireId, hireId));
      return r ?? null;
    },
  };
}

export type HireRatings = ReturnType<typeof hireRatings>;
