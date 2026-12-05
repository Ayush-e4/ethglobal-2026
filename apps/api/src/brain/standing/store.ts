import type { StandingOrderCard, StandingOrderView } from "@app/shared";
import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import type { MarketAgent } from "../../concierge/market";
import type { Db } from "../../db/client";
import {
  type StandingCondition,
  type StandingOrder,
  standingOrders,
  standingRuns,
  users,
} from "../../db/schema";
import type { JobQueue } from "../queue";
import { conditionText } from "./condition";
import type { StandingLimits } from "./config";
import { scheduleText } from "./schedule";

/** What the assistant proposes; checked against every cap before it is saved. */
export interface Proposal {
  title: string;
  agent: MarketAgent;
  input: Record<string, unknown>;
  everyMinutes: number | null;
  dailyAt: string | null;
  timezone: string;
  condition: StandingCondition;
  maxRuns: number;
  budgetUnits: bigint;
  endsAt: Date | null;
}

/** Why an order paused or ended, in words for the person. */
export const WHY: Record<string, string> = {
  needs_limit: "Waiting for you to approve its limit with Face ID.",
  failures: "Paused after failed checks in a row. Nothing was charged for them.",
  fee_up: "Paused: the agent's fee went up since you approved it.",
  condition: "Done: it told you what you asked to hear about.",
  budget: "Done: its budget is spent.",
  max_runs: "Done: it ran as many times as you allowed.",
  expired: "Done: it reached its end date.",
  stopped: "Stopped by you.",
  declined: "Not started.",
  ceiling: "Waiting: today's cap for standing orders is used up. It carries on tomorrow.",
};

const DAY_MS = 86_400_000;
export const LIVE = ["active", "paused"] as const;
const iso = (d: Date | null) => d?.toISOString() ?? null;
const scheduleOf = (o: StandingOrder) =>
  scheduleText({ everyMinutes: o.everyMinutes, dailyAt: o.dailyAt, timezone: o.timezone });

export const orderCard = (o: StandingOrder): StandingOrderCard => ({
  type: "standing_order",
  id: o.id,
  title: o.title,
  agentName: o.agentName,
  skill: o.skill,
  schedule: scheduleOf(o),
  condition: conditionText(o.condition),
  feeUnits: o.feeUnits.toString(),
  maxRuns: o.maxRuns,
  budgetUnits: o.budgetUnits.toString(),
  endsAt: o.endsAt.toISOString(),
});

export const orderView = (o: StandingOrder): StandingOrderView => ({
  id: o.id,
  chatId: o.chatId,
  title: o.title,
  agentName: o.agentName,
  skill: o.skill,
  schedule: scheduleOf(o),
  condition: conditionText(o.condition),
  status: o.status,
  why: o.why ? (WHY[o.why] ?? o.why) : null,
  canResume: o.status === "paused" && o.why === "failures",
  feeUnits: o.feeUnits.toString(),
  maxRuns: o.maxRuns,
  budgetUnits: o.budgetUnits.toString(),
  runs: o.runs,
  spentUnits: o.spentUnits.toString(),
  lastValue: o.lastText,
  lastPayTx: o.lastPayTx,
  lastRunAt: iso(o.lastRunAt),
  nextRunAt: o.status === "active" ? iso(o.nextRunAt) : null,
  endsAt: o.endsAt.toISOString(),
  createdAt: o.createdAt.toISOString(),
});

/** Standing orders, owner-scoped. Every cap is checked here, never left to the model. */
export function standingStore(
  db: Db,
  queue: JobQueue,
  limits: StandingLimits,
  now: () => Date = () => new Date(),
) {
  const liveCount = async (userId: string, except?: string) => {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(standingOrders)
      .where(
        and(
          eq(standingOrders.userId, userId),
          inArray(standingOrders.status, [...LIVE]),
          except ? ne(standingOrders.id, except) : undefined,
        ),
      );
    return r?.n ?? 0;
  };

  return {
    liveCount,

    async propose(
      userId: string,
      chatId: string,
      p: Proposal,
    ): Promise<StandingOrder | { error: string }> {
      const t = now();
      const fee = BigInt(p.agent.feeUnits);
      if ((p.everyMinutes === null) === (p.dailyAt === null))
        return { error: "give either every_minutes or daily_at, not both" };
      if (p.everyMinutes !== null && (p.everyMinutes < limits.minMinutes || p.everyMinutes > 10080))
        return { error: `every_minutes must be between ${limits.minMinutes} and 10080` };
      if (p.dailyAt !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.dailyAt))
        return { error: "daily_at must be HH:MM" };
      if (p.condition.kind !== "always" && !Number.isFinite(p.condition.threshold ?? Number.NaN))
        return { error: "below, above and crosses need a threshold number" };
      if (!Number.isInteger(p.maxRuns) || p.maxRuns < 1 || p.maxRuns > 1000)
        return { error: "max_runs must be 1 to 1000" };
      if (p.budgetUnits < fee) return { error: "the budget must cover at least one run" };
      if (p.budgetUnits > limits.maxBudgetUnits)
        return { error: `the budget can be at most ${Number(limits.maxBudgetUnits) / 1e6} USDC` };
      if (fee > limits.perUserDayUnits)
        return { error: "this agent costs more than the daily cap" };
      const latest = new Date(t.getTime() + limits.maxDays * DAY_MS);
      const endsAt = p.endsAt ?? latest;
      if (Number.isNaN(endsAt.getTime()) || endsAt.getTime() < t.getTime() + 15 * 60_000)
        return { error: "ends_at must be a valid time at least 15 minutes from now" };
      if (endsAt > latest) return { error: `a standing order runs ${limits.maxDays} days at most` };
      if ((await liveCount(userId)) >= limits.maxActive)
        return {
          error: `they already have ${limits.maxActive} standing orders; one must be stopped first`,
        };
      const budget =
        p.budgetUnits < fee * BigInt(p.maxRuns) ? p.budgetUnits : fee * BigInt(p.maxRuns);
      const [o] = await db
        .insert(standingOrders)
        .values({
          userId,
          chatId,
          title: p.title.slice(0, 140),
          skill: p.agent.skill,
          agentName: p.agent.name,
          agentAddress: p.agent.agent.toLowerCase(),
          input: p.input,
          feeUnits: fee,
          everyMinutes: p.everyMinutes,
          dailyAt: p.dailyAt,
          timezone: p.timezone,
          condition: p.condition,
          maxRuns: p.maxRuns,
          budgetUnits: budget,
          endsAt,
          createdAt: t,
          updatedAt: t,
        })
        .returning();
      return o ?? { error: "could not save it" };
    },

    async get(userId: string, id: string) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const [o] = await db
        .select()
        .from(standingOrders)
        .where(and(eq(standingOrders.id, id), eq(standingOrders.userId, userId)));
      return o ?? null;
    },

    /** Running and paused first, then those that ended in the last week. */
    list: (userId: string) =>
      db
        .select()
        .from(standingOrders)
        .where(
          and(
            eq(standingOrders.userId, userId),
            or(
              inArray(standingOrders.status, [...LIVE]),
              and(
                inArray(standingOrders.status, ["done", "stopped"]),
                gte(standingOrders.updatedAt, new Date(now().getTime() - 7 * DAY_MS)),
              ),
            ),
          ),
        )
        .orderBy(
          sql`${standingOrders.status} in ('active','paused') desc`,
          desc(standingOrders.createdAt),
        )
        .limit(20),

    /** Stops at once: no run starts after this (one already paying finishes, like a turn). */
    async stop(userId: string, id: string): Promise<StandingOrder | null> {
      const o = await this.get(userId, id);
      if (!o) return null;
      if (o.status !== "proposed" && o.status !== "active" && o.status !== "paused") return o;
      const proposed = o.status === "proposed";
      const [row] = await db
        .update(standingOrders)
        .set({
          status: proposed ? "declined" : "stopped",
          why: proposed ? "declined" : "stopped",
          nextRunAt: null,
          updatedAt: now(),
        })
        .where(eq(standingOrders.id, o.id))
        .returning();
      return row ?? o;
    },

    /** A paused order runs again (the person tapped Resume): the next run comes in a moment. */
    async resume(userId: string, id: string): Promise<StandingOrder | { error: string }> {
      const o = await this.get(userId, id);
      if (!o) return { error: "not_found" };
      if (o.status !== "paused") return { error: "not_paused" };
      if (o.endsAt <= now()) return { error: "ended" };
      const at = new Date(now().getTime() + 5_000);
      const [row] = await db
        .update(standingOrders)
        .set({ status: "active", why: null, failures: 0, nextRunAt: at, updatedAt: now() })
        .where(and(eq(standingOrders.id, o.id), eq(standingOrders.status, "paused")))
        .returning();
      if (!row) return { error: "not_paused" };
      await queue.send(
        "standing.tick",
        { orderId: row.id, at: at.toISOString() },
        { delaySeconds: 5, key: `${row.id}:${at.getTime()}` },
      );
      return row;
    },

    /** Spent (or being paid right now) by standing orders in the last 24 hours: one person's, or
     * every demo account's together. */
    async spentToday(by: { userId: string } | { demo: true }, tx: Db = db): Promise<bigint> {
      const demoUsers = tx.select({ id: users.id }).from(users).where(eq(users.isDemo, true));
      const [r] = await tx
        .select({ v: sql<string>`coalesce(sum(${standingRuns.feeUnits}), 0)` })
        .from(standingRuns)
        .where(
          and(
            inArray(standingRuns.status, ["paying", "paid"]),
            gte(standingRuns.createdAt, new Date(now().getTime() - DAY_MS)),
            "userId" in by
              ? eq(standingRuns.userId, by.userId)
              : inArray(standingRuns.userId, demoUsers),
          ),
        );
      return BigInt(r?.v ?? 0);
    },
  };
}

export type StandingStore = ReturnType<typeof standingStore>;
