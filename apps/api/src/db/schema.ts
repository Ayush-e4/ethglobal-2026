import type { Card } from "@app/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { GuestField } from "./travel-schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A person using the app: a passkey account, or a demo account from "Try the demo". `worldIss`
 * and `worldSub` are the World ID some accounts linked at Mumbai; nothing links one any more.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    isDemo: boolean("is_demo").notNull().default(false),
    displayName: text("display_name"),
    email: text("email"), // for account notices and a copy of each booking email (optional)
    worldIss: text("world_iss"),
    worldSub: text("world_sub"), // the same person always gets the same one, for this app only
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_world_idx").on(t.worldIss, t.worldSub)],
);

/** One-time challenges a passkey signs. Each works once, for 5 minutes. */
export const authChallenges = pgTable("auth_challenges", {
  challenge: text("challenge").primaryKey(),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
});

/** Signed-in sessions. Only a hash of the cookie token is stored, never the token. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: at("expires_at").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * Passkeys (Face ID, a fingerprint, a phone): the private key never leaves the device; we keep
 * the public key. P-256 only, so the same key can later control the user's wallet contract.
 */
export const passkeys = pgTable(
  "passkeys",
  {
    id: text("id").primaryKey(), // credential id (base64url), as the browser reports it
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    publicKey: text("public_key").notNull(), // COSE, base64url
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    transports: jsonb("transports").$type<string[]>(),
    label: text("label"),
    onWallet: boolean("on_wallet").notNull().default(false), // a key on the user's Face ID wallet
    createdAt: at("created_at").notNull().defaultNow(),
    lastUsedAt: at("last_used_at"),
  },
  (t) => [index("passkeys_user_idx").on(t.userId)],
);

export type WalletStatus = "creating" | "ready" | "failed";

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

/**
 * Each passkey account's Face ID wallet on Hedera: a contract only its passkeys control. Made at
 * sign-up by the sponsor (which pays the gas and gives `giftUnits` of test USDC to start).
 */
export const wallets = pgTable("wallets", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  address: text("address").notNull(), // EVM address, known before the wallet exists
  hederaId: text("hedera_id"), // 0.0.x, once the mirror shows it
  status: text("status").$type<WalletStatus>().notNull().default("creating"),
  giftUnits: bigint("gift_units", { mode: "bigint" }), // null: no gift (yet)
  createdAt: at("created_at").notNull().defaultNow(),
});

/** A conversation with the concierge. */
export const chats = pgTable(
  "chats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    travellerId: uuid("traveller_id"), // who this chat's bookings are for (travel-schema.ts)
    memoryThrough: at("memory_through"), // memory was extracted from messages up to here
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("chats_user_updated_idx").on(t.userId, t.updatedAt)],
);

/** One turn: the text, plus the cards the concierge showed with it. */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    text: text("text").notNull(),
    cards: jsonb("cards").$type<Card[]>().notNull().default([]),
    memoryIds: uuid("memory_ids").array().notNull().default(sql`'{}'::uuid[]`), // memories the reply used
    followup: boolean("followup").notNull().default(false), // sent by us, unprompted
    runId: uuid("run_id"), // the background task this message reports on
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("messages_chat_idx").on(t.chatId, t.createdAt)],
);

/** Quotes the concierge showed in a chat: only these can be booked from it. */
export const quotes = pgTable("quotes", {
  key: text("key").primaryKey(), // the agent's id for the quote (its signed offer)
  chatId: uuid("chat_id")
    .notNull()
    .references(() => chats.id, { onDelete: "cascade" }),
  agentName: text("agent_name").notNull(),
  agentAddress: text("agent_address").notNull(),
  endpoint: text("endpoint").notNull(),
  feeUnits: bigint("fee_units", { mode: "bigint" }).notNull(),
  summary: text("summary").notNull(),
  image: text("image"), // the offer's first photo (https), for alerts
  // What this agent gets of the traveller (its listing says). Empty: the job is for nobody in
  // particular, so hiring it asks no "who is it for" (most jobs).
  guestFields: jsonb("guest_fields").$type<GuestField[]>().notNull().default([]),
  priceUnits: bigint("price_units", { mode: "bigint" }), // the trip price, paid into escrow with the fee
  expiresAt: at("expires_at").notNull(),
});

/** A chat's spending limit on Hedera (a MandateRegistry mandate); the chain enforces it. */
export const limits = pgTable(
  "limits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    mandateId: bigint("mandate_id", { mode: "bigint" }).notNull(),
    owner: text("owner").notNull(), // EVM address whose USDC it spends (the demo wallet, or the user's wallet)
    ownerAccount: text("owner_account").notNull(), // its Hedera id
    payee: text("payee").notNull(), // the one agent it may pay
    budgetUnits: bigint("budget_units", { mode: "bigint" }).notNull(),
    demo: boolean("demo").notNull().default(false),
    expiresAt: at("expires_at").notNull(),
    revokedAt: at("revoked_at"), // cancelled by its owner (with Face ID)
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("limits_chat_idx").on(t.chatId)],
);

export type HireStatus =
  | "paying"
  | "held"
  | "cancelled"
  | "delivered"
  | "released"
  | "refunded"
  | "failed"
  | "disputed"; // the buyer reported a problem during the review: the fee is frozen

/** Every agent the concierge hired: written before paying, followed to the end. */
export const hires = pgTable(
  "hires",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    quoteKey: text("quote_key").notNull(),
    agentName: text("agent_name").notNull(),
    title: text("title").notNull(),
    feeUnits: bigint("fee_units", { mode: "bigint" }).notNull(),
    priceUnits: bigint("price_units", { mode: "bigint" }), // the trip price, in the same escrow
    card: jsonb("card").$type<import("./card-schema").HireCardView>(), // how the agent paid the supplier
    demo: boolean("demo").notNull().default(false),
    status: text("status").$type<HireStatus>().notNull().default("paying"),
    escrowId: text("escrow_id"),
    payTx: text("pay_tx"), // the Hedera transaction that held the fee
    undoUntil: at("undo_until"),
    reviewUntil: at("review_until"), // after delivery: the buyer can report a problem until then
    bookingCancelledAt: at("booking_cancelled_at"), // the guest cancelled it afterwards
    jobUrl: text("job_url"),
    bookingRef: text("booking_ref"),
    note: text("note"),
    guestName: text("guest_name"), // who it's booked for, for its receipt and confirmation
    guestEmail: text("guest_email"),
    // A watching agent (PriceGuard) keeps working after it's paid: followed until its watch ends.
    watching: boolean("watching").notNull().default(false),
    rebooksSeen: integer("rebooks_seen").notNull().default(0),
    watchNote: text("watch_note"), // e.g. "Saved ₹800 · 1 rebook · watching until 20 Dec"
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("hires_chat_idx").on(t.chatId), index("hires_status_idx").on(t.status)],
);

/**
 * Phone alerts: the Telegram chat a user linked with our bot (one chat per account, one account
 * per chat), by tapping Start on a one-time link. Until then, `linkCode` waits for that tap.
 */
export const alertChannels = pgTable(
  "alert_channels",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    telegramChatId: text("telegram_chat_id"),
    linkCode: text("link_code"),
    appChatId: uuid("app_chat_id"), // the Shikigami chat their Telegram messages go to (/new: another)
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("alert_channels_chat_idx").on(t.telegramChatId)],
);

/** Each hire's live message in its owner's Telegram chat, edited as the hire moves on. */
export const hireAlerts = pgTable("hire_alerts", {
  hireId: uuid("hire_id")
    .primaryKey()
    .references(() => hires.id, { onDelete: "cascade" }),
  telegramChatId: text("telegram_chat_id").notNull(),
  messageId: integer("message_id").notNull(),
  photo: boolean("photo").notNull().default(false), // edited as a caption, not as text
  shown: text("shown").notNull(), // what it shows now, so unchanged hires aren't edited
});

export type User = typeof users.$inferSelect;
export type AlertChannel = typeof alertChannels.$inferSelect;
export type Hire = typeof hires.$inferSelect;
export type Wallet = typeof wallets.$inferSelect;
export type Limit = typeof limits.$inferSelect;
export type Chat = typeof chats.$inferSelect;
export type Message = typeof messages.$inferSelect;

// The brain: transcript items, memory, loops, runs, settings, usage.
export * from "./brain-schema";
// The (mock) card issuer's ledger: agents pay hotels and airlines with one-time cards.
export * from "./card-schema";
// Deal drops: one claim per account.
export * from "./deal-schema";
// Paying in person: merchants and their payment requests.
export * from "./inperson-schema";
// Saved travellers.
// Questions to lookup agents (paid per lookup).
export * from "./lookup-schema";
// The marketplace's reviews of agents.
export * from "./market-schema";
// Apps connected to an account (OAuth): Claude, for one.
export * from "./oauth-schema";
// The market's records: agents' signed listings and deliveries, receipts, ratings, disputes.
export * from "./records-schema";
export * from "./travel-schema";
export * from "./world-schema"; // World ID checks and bonus (Mumbai only; no longer written)
