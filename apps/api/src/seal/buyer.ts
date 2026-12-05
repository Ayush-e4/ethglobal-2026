import { deriveKeypair, openResult, type SealKeypair } from "@app/seal";
import { eq } from "drizzle-orm";
import { type Hex, hexToBytes } from "viem";
import type { Db } from "../db/client";
import { type Hire, quotes } from "../db/schema";

/**
 * The buyer's sealing keys. We are the user's client: each hire gets its own keypair, derived from
 * the concierge's key and the hire's id, so nothing more is stored and a restart can still open
 * a result that arrives later. The public half goes to the agent with the booking; the agent
 * seals what it delivers to it (docs/sealed-jobs.md).
 */
export const buyerKeys = (conciergeKey: Hex) => ({
  forHire: (hireId: string): SealKeypair =>
    deriveKeypair(hexToBytes(conciergeKey), `buyer/hire/${hireId}`),
});
export type BuyerKeys = ReturnType<typeof buyerKeys>;

export interface Delivered {
  result?: string;
  confirmation?: string;
  reference?: string;
}

/** Opens what a sealed job delivered, with the hire's key; null (and logged) if it can't be. */
export function resultOpener(db: Db, keys: BuyerKeys) {
  return async (hire: Hire, sealed: unknown): Promise<Delivered | null> => {
    if (!hire.escrowId) return null;
    try {
      const [q] = await db
        .select({ agent: quotes.agentAddress })
        .from(quotes)
        .where(eq(quotes.key, hire.quoteKey))
        .limit(1);
      if (!q) return null;
      return openResult<Delivered>(keys.forHire(hire.id), q.agent, hire.escrowId, sealed);
    } catch {
      console.error(`hire ${hire.id.slice(0, 8)}: its sealed result could not be opened`);
      return null;
    }
  };
}
