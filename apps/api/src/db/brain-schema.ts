import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { chats, messages, users } from "./schema";

/**
 * The brain's tables: the model-facing transcript, memory, open loops and follow-ups, background
 * runs, and the per-user settings. docs/brain.md says what each is for.
 */
const at = (name: string) => timestamp(name, { withTimezone: true });
const owner = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

/** Postgres full-text search column (always generated from another column). */
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** One Responses API item, exactly as the model made it (or as we sent it), in order. */
export const messageItems = pgTable(
  "message_items",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    itemType: text("item_type").notNull(),
    callId: text("call_id"),
    item: jsonb("item").$type<Record<string, unknown>>().notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("message_items_msg_seq").on(t.messageId, t.seq),
    index("message_items_chat_idx").on(t.chatId, t.id),
  ],
);

export type MemoryKind = "fact" | "preference" | "instruction" | "event";
export type MemoryStatus = "active" | "pending_confirm" | "superseded" | "deleted";

/** What we know about a person, one short third-person statement per row. */
export const memories = pgTable(
  "memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: owner(),
    kind: text("kind").$type<MemoryKind>().notNull(),
    subject: text("subject").$type<"self" | "other">().notNull().default("self"),
    subjectName: text("subject_name"),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    importance: integer("importance").notNull().default(5), // 1 to 10
    confidence: real("confidence").notNull().default(1), // 0 to 1
    source: text("source").$type<"explicit" | "inferred" | "user_edit">().notNull(),
    status: text("status").$type<MemoryStatus>().notNull().default("active"),
    validFrom: at("valid_from").notNull().defaultNow(),
    validTo: at("valid_to"),
    supersededBy: uuid("superseded_by"),
    pinned: boolean("pinned").notNull().default(false),
    sourceChatId: uuid("source_chat_id"),
    sourceMessageIds: uuid("source_message_ids").array().notNull().default(sql`'{}'::uuid[]`),
    embedding: vector("embedding", { dimensions: 1536 }),
    embeddingModel: text("embedding_model"),
    tsv: tsvector("tsv").generatedAlwaysAs(sql`to_tsvector('english', content)`),
    lastUsedAt: at("last_used_at"),
    useCount: integer("use_count").notNull().default(0),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("memories_user_status_idx").on(t.userId, t.status),
    uniqueIndex("memories_user_hash_idx")
      .on(t.userId, t.contentHash)
      .where(sql`${t.status} = 'active'`),
    index("memories_tsv_idx").using("gin", t.tsv),
  ],
);

/** Every change to memory, so nothing changes silently. */
export const memoryEvents = pgTable(
  "memory_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    memoryId: uuid("memory_id")
      .notNull()
      .references(() => memories.id, { onDelete: "cascade" }),
    userId: owner(),
    op: text("op").$type<"add" | "update" | "supersede" | "delete" | "restore">().notNull(),
    oldContent: text("old_content"),
    newContent: text("new_content"),
    actor: text("actor").$type<"user" | "chat_tool" | "background">().notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("memory_events_memory_idx").on(t.memoryId)],
);

/** A short summary of a finished stretch of a chat: "that thing we discussed". */
export const chatSummaries = pgTable(
  "chat_summaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userId: owner(),
    throughMessageId: uuid("through_message_id").notNull(),
    summary: text("summary").notNull(),
    topics: text("topics").array().notNull().default(sql`'{}'::text[]`),
    embedding: vector("embedding", { dimensions: 1536 }),
    tsv: tsvector("tsv").generatedAlwaysAs(sql`to_tsvector('english', summary)`),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("chat_summaries_user_idx").on(t.userId),
    index("chat_summaries_chat_idx").on(t.chatId),
  ],
);

export type LoopKind = "reminder" | "watch" | "commitment" | "unfinished";
export type LoopStatus = "open" | "snoozed" | "done" | "dismissed" | "expired";
export type WatchSpec = {
  url: string;
  what: string;
  everyMinutes: number;
  lastHash?: string;
  lastText?: string;
  failures?: number;
};

/** Something still open for a person: a reminder, a page to watch, a promise, an unfinished job. */
export const openLoops = pgTable(
  "open_loops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: owner(),
    chatId: uuid("chat_id").references(() => chats.id, { onDelete: "set null" }),
    kind: text("kind").$type<LoopKind>().notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    consent: text("consent").$type<"explicit" | "accepted" | "inferred">().notNull(),
    status: text("status").$type<LoopStatus>().notNull().default("open"),
    dueAt: at("due_at"),
    rrule: text("rrule"),
    watchSpec: jsonb("watch_spec").$type<WatchSpec>(),
    nextCheckAt: at("next_check_at"),
    nudgeCount: integer("nudge_count").notNull().default(0),
    ignoredCount: integer("ignored_count").notNull().default(0),
    lastNudgedAt: at("last_nudged_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("open_loops_user_status_idx").on(t.userId, t.status)],
);

/** A message we planned to send, and what happened to it. */
export const followups = pgTable(
  "followups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: owner(),
    openLoopId: uuid("open_loop_id").references(() => openLoops.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"reminder" | "check_in" | "watch_alert" | "task_result">().notNull(),
    scheduledFor: at("scheduled_for").notNull(),
    status: text("status")
      .$type<"scheduled" | "sent" | "skipped" | "cancelled">()
      .notNull()
      .default("scheduled"),
    gate: jsonb("gate").$type<Record<string, unknown>>(),
    channel: text("channel").$type<"in_app" | "telegram">().notNull().default("in_app"),
    messageId: uuid("message_id"),
    outcome: text("outcome"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("followups_user_sent_idx").on(t.userId, t.status, t.scheduledFor)],
);

export type RunKind = "task" | "research" | "browser" | "market_hire" | "watch_check";
export type RunStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled";

/** Background work: a task the assistant took on, or a check it runs. */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: owner(),
    chatId: uuid("chat_id").references(() => chats.id, { onDelete: "set null" }),
    kind: text("kind").$type<RunKind>().notNull(),
    title: text("title").notNull(),
    status: text("status").$type<RunStatus>().notNull().default("queued"),
    input: jsonb("input").$type<Record<string, unknown>>(),
    output: jsonb("output").$type<Record<string, unknown>>(),
    error: jsonb("error").$type<Record<string, unknown>>(),
    jobId: text("job_id"),
    stepCount: integer("step_count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    startedAt: at("started_at"),
    finishedAt: at("finished_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("agent_runs_user_idx").on(t.userId, t.createdAt)],
);

/** What a run did, step by step; streamed to the app. */
export const runEvents = pgTable(
  "run_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    type: text("type")
      .$type<
        | "status"
        | "step"
        | "tool_call"
        | "tool_result"
        | "screenshot"
        | "approval_request"
        | "message"
        | "error"
      >()
      .notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [unique("run_events_run_seq").on(t.runId, t.seq)],
);

/** How each person wants the assistant to behave. `timezone` has no default: the browser sets it. */
export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  memoryMode: text("memory_mode").$type<"on" | "paused" | "off">().notNull().default("on"),
  proactiveLevel: text("proactive_level")
    .$type<"off" | "low" | "normal">()
    .notNull()
    .default("low"),
  quietStart: text("quiet_start"), // "22:00", in their timezone
  quietEnd: text("quiet_end"), // "08:00"
  timezone: text("timezone"),
  customInstructions: text("custom_instructions"),
  maxNudgesPerDay: integer("max_nudges_per_day").notNull().default(2),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

/** Every model call's usage, for the cost report and the daily caps. */
export const modelUsage = pgTable(
  "model_usage",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    chatId: uuid("chat_id"),
    runId: uuid("run_id"),
    purpose: text("purpose").notNull(), // chat, extract, consolidate, summarize, gate, task, watch, embed
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    reasoningTokens: integer("reasoning_tokens").notNull().default(0),
    webSearches: integer("web_searches").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("model_usage_user_idx").on(t.userId, t.createdAt),
    index("model_usage_day_idx").on(t.createdAt),
  ],
);

export type Memory = typeof memories.$inferSelect;
export type OpenLoop = typeof openLoops.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type UserSettings = typeof userSettings.$inferSelect;
