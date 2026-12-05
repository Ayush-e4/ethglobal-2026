import {
  bigserial,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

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

export type UserSettings = typeof userSettings.$inferSelect;
