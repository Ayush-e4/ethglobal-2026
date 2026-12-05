import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { marketAuctions } from "../db/schema";
import type { RecordPublisher } from "../records/publisher";

/** What a request for quotes came to. No job details, no buyer: see docs/market-bids.md. */
export interface AuctionOutcome {
  kind: "quote" | "lookup";
  skill: string;
  asked: number;
  bids: number;
  winner: { address: string; name: string; totalUnits: bigint };
  commitment: string;
}

/**
 * Makes each auction public: a row for the app, and an entry on the market's topic on Hedera
 * (best effort, like every record). It takes the outcome only, so nothing about the job (which
 * may be sealed) or the person asking can reach it.
 */
export function auctionRecords(db: Db, pub: RecordPublisher) {
  return {
    async record(a: AuctionOutcome): Promise<void> {
      const winner = a.winner.address.toLowerCase();
      const [row] = await db
        .insert(marketAuctions)
        .values({
          kind: a.kind,
          skill: a.skill,
          asked: a.asked,
          bids: a.bids,
          winner,
          winnerName: a.winner.name,
          winningUnits: a.winner.totalUnits,
          commitment: a.commitment,
        })
        .returning({ id: marketAuctions.id });
      if (!row) return;
      void pub.publish(
        {
          type: "auction",
          kind: a.kind,
          skill: a.skill,
          asked: a.asked,
          bids: a.bids,
          winner,
          winningUnits: a.winner.totalUnits.toString(),
          commitment: a.commitment,
        },
        (at) =>
          db
            .update(marketAuctions)
            .set({ hcsSeq: at.seq, hcsTx: at.tx })
            .where(eq(marketAuctions.id, row.id)),
      );
    },
  };
}

export type AuctionRecords = ReturnType<typeof auctionRecords>;

/** The one function the assistant's tools call to make an auction public. */
export const auctionRecorder = (db: Db, pub: RecordPublisher) => auctionRecords(db, pub).record;
