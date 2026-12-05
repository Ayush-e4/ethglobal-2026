import { integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

export type ReviewStatus = "approved" | "failed" | "suspended";
export interface ReviewCheck {
  id: string;
  ok: boolean;
  note: string;
}

/**
 * The marketplace's review of each listed agent: the market shows only approved ones. Who
 * answers for it (us, or the signed-in person whose agent key signed that they run it), its last
 * checks, and how many in a row failed. Each change is also written to the market's public topic
 * on Hedera (HCS), for anyone to see.
 */
export const agentReviews = pgTable("agent_reviews", {
  agent: text("agent").primaryKey(), // its address, lowercase
  status: text("status").$type<ReviewStatus>().notNull(),
  operator: text("operator").$type<"agentnet" | "person">().notNull(),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  checks: jsonb("checks").$type<ReviewCheck[]>().notNull(),
  failures: integer("failures").notNull().default(0), // reviews failed in a row
  note: text("note"),
  hcsSeq: integer("hcs_seq"), // its newest entry on the market's public topic
  hcsTx: text("hcs_tx"),
  publishedAt: at("published_at"),
  checkedAt: at("checked_at").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
});

export type AgentReview = typeof agentReviews.$inferSelect;
