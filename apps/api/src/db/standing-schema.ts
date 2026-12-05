import type { StandingStatus } from "@app/shared";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { chats, users } from "./schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

/**
 * When a run tells the person: every run (a digest), once when a number goes below or above a
 * threshold (then the order stops), or each time it crosses one. `field` is the answer line the
 * number is read from (null: the first line).
 */
export interface StandingCondition {
  kind: "always" | "below" | "above" | "crosses";
  field: string | null;
  threshold: number | null;
}

/**
 * A standing order (docs/standing-orders.md): ask one lookup agent on a schedule, paid per run
 * within the budget, run count and end date the person approved by tapping Start. Proposed by the
 * assistant, it does nothing until then. Every limit is checked here, in code, on every run.
 */
export const standingOrders = pgTable(
  "standing_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    skill: text("skill").notNull(),
    agentName: text("agent_name").notNull(),
    agentAddress: text("agent_address").notNull(), // lowercase: the one agent it may pay
    input: jsonb("input").$type<Record<string, unknown>>().notNull(), // the agent's form, filled in
    feeUnits: bigint("fee_units", { mode: "bigint" }).notNull(), // per run, fixed when proposed
    everyMinutes: integer("every_minutes"), // every N minutes, or…
    dailyAt: text("daily_at"), // …once a day at "HH:MM" in `timezone`
    timezone: text("timezone").notNull(),
    condition: jsonb("condition").$type<StandingCondition>().notNull(),
    maxRuns: integer("max_runs").notNull(),
    budgetUnits: bigint("budget_units", { mode: "bigint" }).notNull(), // the most it may spend
    endsAt: at("ends_at").notNull(),
    status: text("status").$type<StandingStatus>().notNull().default("proposed"),
    why: text("why"), // why it paused or ended: needs_limit, failures, budget, max_runs, …
    runs: integer("runs").notNull().default(0), // paid runs
    spentUnits: bigint("spent_units", { mode: "bigint" }).notNull().default(sql`0`),
    failures: integer("failures").notNull().default(0), // failed runs in a row
    lastValue: doublePrecision("last_value"), // the number the condition last read
    lastText: text("last_text"), // what the last run said, e.g. "1 ETH = 3,012.40 USDC"
    lastPayTx: text("last_pay_tx"),
    lastRunAt: at("last_run_at"),
    nextRunAt: at("next_run_at"), // the tick due next: a job for another time is stale
    startedAt: at("started_at"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("standing_orders_user_status").on(t.userId, t.status)],
);

/**
 * One run (tick) of a standing order: claimed before anything is paid, unique per order and due
 * time, so a retried job can never pay twice for the same tick. `paying` while the lookup is out.
 */
export const standingRuns = pgTable(
  "standing_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => standingOrders.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dueAt: at("due_at").notNull(),
    status: text("status").$type<"paying" | "paid" | "failed" | "skipped">().notNull(),
    feeUnits: bigint("fee_units", { mode: "bigint" }).notNull().default(sql`0`),
    value: doublePrecision("value"),
    payTx: text("pay_tx"),
    fired: boolean("fired").notNull().default(false), // the condition was met: the person was told
    note: text("note"), // the answer's title, or why it failed or was skipped
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("standing_runs_tick").on(t.orderId, t.dueAt),
    index("standing_runs_user_created").on(t.userId, t.createdAt),
  ],
);

export type StandingOrder = typeof standingOrders.$inferSelect;
export type StandingRun = typeof standingRuns.$inferSelect;
