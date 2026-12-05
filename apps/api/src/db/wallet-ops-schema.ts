import { bigint, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

/** What a prepared Face ID approval is for, so its second step can be checked against it. */
export type WalletOpMeta =
  | {
      kind: "limit";
      chatId: string;
      payee: string;
      budgetUnits: string;
      expiresAt: string; // ISO, the limit's
    }
  | { kind: "revoke"; limitId: string }
  | { kind: "device"; passkeyId: string; add: boolean }; // let a device approve, or shut it out

/**
 * A move a Face ID wallet is about to make: the batch, and the digest its passkey signs. Kept
 * here (not in memory) so an approval survives a restart; each one works once, for 5 minutes.
 */
export const walletOps = pgTable("wallet_ops", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  wallet: text("wallet").notNull(),
  calls: jsonb("calls").$type<{ to: string; value: string; data: string }[]>().notNull(),
  deadline: bigint("deadline", { mode: "bigint" }).notNull(), // unix seconds
  digest: text("digest").notNull(),
  meta: jsonb("meta").$type<WalletOpMeta>().notNull(),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
});
