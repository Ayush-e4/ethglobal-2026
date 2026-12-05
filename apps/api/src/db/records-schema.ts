import type { Form, Service } from "@app/shared";
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { hires, users } from "./schema";

const at = (name: string) => timestamp(name, { withTimezone: true });
// Where a record is on the market's public topic (HCS): its number there and the transaction
// that wrote it. Null until it's written (best effort: the app never waits for it).
const onHedera = () => ({ hcsSeq: integer("hcs_seq"), hcsTx: text("hcs_tx") });

/**
 * The market's agents as they are now: each one's newest signed listing, flattened for reading.
 * Agents publish their own listing (signed with their key, checked here), so this is what they
 * said, not what we decided; whether one is shown is our review's call (agent_reviews).
 */
export const marketAgents = pgTable("market_agents", {
  address: text("address").primaryKey(), // its EVM address, lowercase: the key that signs
  name: text("name").notNull(),
  skill: text("skill").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  endpoint: text("endpoint").notNull(),
  hederaAccount: text("hedera_account").notNull(),
  erc8004Id: text("erc8004_id"), // its ERC-8004 agent id on Hedera, once we've confirmed it
  feeUnits: bigint("fee_units", { mode: "bigint" }).notNull(),
  kind: text("kind").$type<"booking" | "lookup">().notNull().default("booking"),
  form: jsonb("form").$type<Form>(),
  service: jsonb("service").$type<Service>(),
  // Null: the listing has no `guest` field, so nobody is asked who the job is for. `[]`: it books
  // in someone's name (name, email, phone); plus `bornOn`/`gender` if listed.
  guest: jsonb("guest").$type<("bornOn" | "gender")[]>(),
  listingId: uuid("listing_id").notNull(), // the signed listing this came from
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

/** Every listing an agent signed and we accepted: the record as signed, and its signature. */
export const marketListings = pgTable(
  "market_listings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agent: text("agent").notNull(), // lowercase
    skill: text("skill").notNull(),
    feeUnits: bigint("fee_units", { mode: "bigint" }).notNull(),
    kind: text("kind").$type<"booking" | "lookup">().notNull(),
    form: jsonb("form").$type<Form>(),
    service: jsonb("service").$type<Service>(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(), // exactly what was signed
    digest: text("digest").notNull(),
    signature: text("signature").notNull(),
    issuedAt: at("issued_at").notNull(),
    ...onHedera(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("market_listings_digest_idx").on(t.agent, t.digest)],
);

/**
 * Each agent's own signed account of a paid job (delivered, or refunded), for a hire we know:
 * how many jobs an agent delivered is counted from these.
 */
export const marketDeliveries = pgTable(
  "market_deliveries",
  {
    escrowId: text("escrow_id").notNull(), // the job on Hedera
    status: text("status").$type<"delivered" | "refunded">().notNull(),
    agent: text("agent").notNull(), // lowercase
    task: text("task").notNull(),
    quoteKey: text("quote_key").notNull(),
    resultHash: text("result_hash"),
    signature: text("signature").notNull(),
    ...onHedera(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.escrowId, t.status] }),
    index("market_deliveries_agent_idx").on(t.agent),
  ],
);

/** Every payment the app made (a hire's escrow, a lookup, a shop): pointers to Hedera. */
export const marketReceipts = pgTable(
  "market_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<"hire" | "lookup" | "shop">().notNull(),
    job: text("job").notNull(), // the escrow (a hire) or a hash naming the lookup or payment
    task: text("task").notNull(),
    mandateId: text("mandate_id").notNull(),
    payer: text("payer").notNull(), // Hedera account
    payTo: text("pay_to").notNull(),
    amountUnits: bigint("amount_units", { mode: "bigint" }).notNull(),
    hederaTx: text("hedera_tx").notNull(), // the payment itself: the real proof
    ...onHedera(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("market_receipts_tx_idx").on(t.hederaTx)],
);

/**
 * Ratings of agents: one per paid hire the agent delivered, by the account that paid for it.
 * Rating the same hire again replaces it. Only the agent, job and score go public.
 */
export const marketRatings = pgTable(
  "market_ratings",
  {
    hireId: uuid("hire_id")
      .primaryKey()
      .references(() => hires.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    agent: text("agent").notNull(), // lowercase
    escrowId: text("escrow_id").notNull(),
    score: smallint("score").notNull(),
    ...onHedera(),
    erc8004Tx: text("erc8004_tx"), // the same rating as ERC-8004 feedback on Hedera
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("market_ratings_agent_idx").on(t.agent)],
);

/** A problem a paying buyer reported with a hire, and how it ended: part of the agent's record. */
export const marketDisputes = pgTable(
  "market_disputes",
  {
    hireId: uuid("hire_id")
      .primaryKey()
      .references(() => hires.id, { onDelete: "cascade" }),
    agent: text("agent").notNull(), // lowercase
    escrowId: text("escrow_id").notNull(),
    reason: text("reason").$type<"not_found" | "wrong_details" | "other">().notNull(),
    outcome: text("outcome").$type<"open" | "refunded">().notNull(),
    ...onHedera(), // its newest entry (filed, then settled)
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("market_disputes_agent_idx").on(t.agent)],
);

export type MarketAgentRow = typeof marketAgents.$inferSelect;
export type MarketRating = typeof marketRatings.$inferSelect;
