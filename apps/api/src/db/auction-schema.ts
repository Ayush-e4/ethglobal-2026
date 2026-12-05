import { bigint, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Every request for quotes (and every choice among lookup agents) is public: how many agents
 * were asked, how many bid, who won and at what price, and a hash of the bids. Never the job's
 * details (they may be sealed) and never who asked: this table has no user or chat.
 */
export const marketAuctions = pgTable(
  "market_auctions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<"quote" | "lookup">().notNull(),
    skill: text("skill").notNull(),
    asked: integer("asked").notNull(), // agents the request went to
    bids: integer("bids").notNull(), // valid, signed bids (for a lookup: agents able to answer)
    winner: text("winner").notNull(), // the winning agent's address, lowercase
    winnerName: text("winner_name").notNull(),
    winningUnits: bigint("winning_units", { mode: "bigint" }).notNull(), // fee plus any price in escrow
    commitment: text("commitment").notNull(), // keccak256 of the bids (agent, offer, total)
    hcsSeq: integer("hcs_seq"),
    hcsTx: text("hcs_tx"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("market_auctions_created_idx").on(t.createdAt)],
);

export type MarketAuction = typeof marketAuctions.$inferSelect;
