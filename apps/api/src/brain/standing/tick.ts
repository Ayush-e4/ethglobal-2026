import { type Card, checkForm } from "@app/shared";
import { and, eq, sql } from "drizzle-orm";
import { rankAgents } from "../../concierge/market";
import type { ToolDeps } from "../../concierge/tool-types";
import type { Db } from "../../db/client";
import {
  type StandingOrder,
  standingOrders,
  standingRuns,
  type User,
  users,
} from "../../db/schema";
import { NeedsLimit } from "../../hiring/limits";
import type { Notify } from "../loops/followups";
import { isQuiet, quietEnds } from "../loops/time";
import type { JobQueue } from "../queue";
import { getSettings, zoneOf } from "../settings";
import { evaluate, numeric, readValue } from "./condition";
import type { StandingLimits } from "./config";
import { nextRun } from "./schedule";
import { standingStore } from "./store";
import { standingLimitCard } from "./terms";

export interface StandingDeps {
  db: Db;
  queue: JobQueue;
  market: ToolDeps; // `ask` pays a lookup agent exactly like ask_agent (sealed when it can be)
  limits: StandingLimits;
  notify?: Notify;
  now?: () => Date;
}

type AnswerCard = Extract<Card, { type: "answer" }>;
export type TickOutcome =
  | { kind: "skipped"; why: "inactive" | "stale" | "quiet" | "ceiling"; next?: Date }
  | { kind: "ended"; why: string }
  | { kind: "needs_limit"; card: Extract<Card, { type: "limit" }> }
  | { kind: "failed"; message: string; paused: boolean; feeUp?: boolean }
  | {
      kind: "paid";
      card: AnswerCard;
      text: string; // the line the condition read, e.g. "1 ETH = 3,012.40 USDC"
      value: number | null;
      prev: number | null;
      fired: boolean;
      ended: string | null; // why it stopped after this run
      paused: boolean; // its answers had no number to read, too many times in a row
    };

/** Why an order ends before (or after) a run: its end date, its run count, or its budget. */
export function endReason(o: StandingOrder, now: Date): string | null {
  if (now >= o.endsAt) return "expired";
  if (o.runs >= o.maxRuns) return "max_runs";
  if (o.spentUnits + o.feeUnits > o.budgetUnits) return "budget";
  return null;
}

const secondsUntil = (t: Date, now: Date) =>
  Math.max(1, Math.ceil((t.getTime() - now.getTime()) / 1000));

/**
 * One run of a standing order, due at `dueIso`. Checks everything first (still active, this is the
 * tick due, not past its end, runs or budget; quiet hours for a digest), then claims the tick in
 * one transaction (the order moves on to its next tick, a run row is written, the daily caps are
 * checked under a lock), and only then pays and asks. A retried or duplicate job finds the tick
 * already claimed and pays nothing. The next tick is queued before the lookup goes out.
 */
export async function tick(
  d: StandingDeps,
  orderId: string,
  dueIso: string,
): Promise<{ order: StandingOrder | null; out: TickOutcome }> {
  const { db, limits } = d;
  const now = (d.now ?? (() => new Date()))();
  const due = new Date(dueIso);
  const [o] = await db.select().from(standingOrders).where(eq(standingOrders.id, orderId));
  if (o?.status !== "active")
    return { order: o ?? null, out: { kind: "skipped", why: "inactive" } };
  if (o.nextRunAt?.getTime() !== due.getTime())
    return { order: o, out: { kind: "skipped", why: "stale" } };
  const [user] = await db.select().from(users).where(eq(users.id, o.userId));
  if (!user) return { order: o, out: { kind: "skipped", why: "inactive" } };
  const setIfActive = (set: Partial<StandingOrder>) =>
    db
      .update(standingOrders)
      .set({ ...set, updatedAt: now })
      .where(and(eq(standingOrders.id, o.id), eq(standingOrders.status, "active")));
  const queueAt = (at: Date) =>
    d.queue.send(
      "standing.tick",
      { orderId: o.id, at: at.toISOString() },
      { delaySeconds: secondsUntil(at, now), key: `${o.id}:${at.getTime()}` },
    );

  const before = endReason(o, now);
  if (before) {
    await setIfActive({ status: "done", why: before, nextRunAt: null });
    return { order: o, out: { kind: "ended", why: before } };
  }
  // A digest waits out quiet hours; an alert the person asked for doesn't (like exact reminders).
  if (o.condition.kind === "always") {
    const s = await getSettings(db, o.userId);
    const tz = zoneOf(s);
    if (isQuiet(now, tz, s.quietStart, s.quietEnd)) {
      const at = quietEnds(now, tz, s.quietStart, s.quietEnd);
      await db
        .update(standingOrders)
        .set({ nextRunAt: at, updatedAt: now })
        .where(and(eq(standingOrders.id, o.id), eq(standingOrders.nextRunAt, due)));
      await queueAt(at);
      return { order: o, out: { kind: "skipped", why: "quiet", next: at } };
    }
  }

  const next = nextRun(o, now);
  const claim = await claimTick(d, o, user, due, next, now);
  if (claim === "stale") return { order: o, out: { kind: "skipped", why: "stale" } };
  await queueAt(next);
  if (claim === "ceiling") return { order: o, out: { kind: "skipped", why: "ceiling", next } };

  const runDone = (set: Partial<typeof standingRuns.$inferInsert>) =>
    db
      .update(standingRuns)
      .set(set)
      .where(and(eq(standingRuns.orderId, o.id), eq(standingRuns.dueAt, due)));
  const fail = async (message: string): Promise<{ order: StandingOrder; out: TickOutcome }> => {
    await runDone({ status: "failed", feeUnits: BigInt(0), note: message.slice(0, 300) });
    const failures = o.failures + 1;
    const paused = failures >= limits.failuresToPause;
    await db.update(standingOrders).set({ failures }).where(eq(standingOrders.id, o.id));
    if (paused) await setIfActive({ status: "paused", why: "failures", nextRunAt: null });
    return { order: o, out: { kind: "failed", message, paused } };
  };

  let agent: Awaited<ReturnType<ToolDeps["market"]["agents"]>>[number] | undefined;
  try {
    const found = (await d.market.market.agents(o.skill)).filter(
      (a) => a.kind === "lookup" && a.form && a.agent.toLowerCase() === o.agentAddress,
    );
    agent = rankAgents(found)[0];
  } catch {
    return fail("the market couldn't be reached");
  }
  if (!agent?.form) return fail(`${o.agentName} isn't on the market right now`);
  if (BigInt(agent.feeUnits) > o.feeUnits) {
    await runDone({ status: "failed", feeUnits: BigInt(0), note: "the agent's fee went up" });
    await setIfActive({ status: "paused", why: "fee_up", nextRunAt: null });
    const out = { kind: "failed", message: "its fee went up", paused: true, feeUp: true } as const;
    return { order: o, out };
  }
  const filled = checkForm(agent.form, o.input, { coerce: true });
  if (!filled.ok) return fail(filled.problems.join("; "));
  if (!d.market.ask) return fail("lookups aren't available");

  let r: Awaited<ReturnType<NonNullable<ToolDeps["ask"]>>>;
  try {
    r = await d.market.ask(user, o.chatId, agent, filled.values);
  } catch (err) {
    if (!(err instanceof NeedsLimit))
      return fail(err instanceof Error ? err.message : "the lookup failed");
    await runDone({ status: "failed", feeUnits: BigInt(0), note: "needs a limit" });
    await setIfActive({ status: "paused", why: "needs_limit", nextRunAt: null });
    return { order: o, out: { kind: "needs_limit", card: standingLimitCard(o, now) } };
  }

  const { value, text } = readValue(r.answer, o.condition.field);
  const unreadable = numeric(o.condition) && value === null;
  const ev = evaluate(o.condition, value, o.lastValue);
  const after: StandingOrder = {
    ...o,
    runs: o.runs + 1,
    spentUnits: o.spentUnits + r.feeUnits,
    failures: unreadable ? o.failures + 1 : 0,
    lastValue: value ?? o.lastValue,
  };
  const ended = ev.fire && ev.once ? "condition" : endReason(after, now);
  const paused = !ended && after.failures >= limits.failuresToPause;
  await runDone({
    status: "paid",
    feeUnits: r.feeUnits,
    value,
    payTx: r.payTx,
    fired: ev.fire,
    note: r.answer.title.slice(0, 300),
  });
  await db
    .update(standingOrders)
    .set({
      runs: sql`${standingOrders.runs} + 1`,
      spentUnits: sql`${standingOrders.spentUnits} + ${r.feeUnits}`,
      failures: after.failures,
      lastValue: after.lastValue,
      lastText: text.slice(0, 300),
      lastPayTx: r.payTx,
      lastRunAt: now,
      updatedAt: now,
    })
    .where(eq(standingOrders.id, o.id));
  if (ended) await setIfActive({ status: "done", why: ended, nextRunAt: null });
  else if (paused) await setIfActive({ status: "paused", why: "failures", nextRunAt: null });
  else if (o.why === "ceiling") await setIfActive({ why: null });
  const card: AnswerCard = {
    type: "answer",
    agentName: agent.name,
    skill: agent.skill,
    title: r.answer.title,
    lines: r.answer.lines,
    source: r.answer.source,
    feeUnits: r.feeUnits.toString(),
    payTx: r.payTx,
    ...(r.sealed ? { sealed: r.sealed } : {}),
  };
  return {
    order: after,
    out: { kind: "paid", card, text, value, prev: o.lastValue, fired: ev.fire, ended, paused },
  };
}

/**
 * Claims the tick: under a per-person lock (one lock for every demo account, as the demo cap spans
 * them), the order moves to its next tick only if this one is still due, and a run row is written
 * as `paying` (or `skipped` when a daily cap would be passed). Unique per order and due time.
 */
async function claimTick(
  d: StandingDeps,
  o: StandingOrder,
  user: User,
  due: Date,
  next: Date,
  now: Date,
): Promise<"claimed" | "ceiling" | "stale"> {
  return d.db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const lock = user.isDemo ? "standing:demo" : `standing:${user.id}`;
    await t.execute(sql`select pg_advisory_xact_lock(hashtext(${lock}))`);
    const [moved] = await t
      .update(standingOrders)
      .set({ nextRunAt: next, updatedAt: now })
      .where(
        and(
          eq(standingOrders.id, o.id),
          eq(standingOrders.status, "active"),
          eq(standingOrders.nextRunAt, due),
        ),
      )
      .returning({ id: standingOrders.id });
    if (!moved) return "stale";
    const store = standingStore(t, d.queue, d.limits, () => now);
    const over =
      (await store.spentToday({ userId: user.id }, t)) + o.feeUnits > d.limits.perUserDayUnits ||
      (user.isDemo &&
        (await store.spentToday({ demo: true }, t)) + o.feeUnits > d.limits.demoDayUnits);
    const [run] = await t
      .insert(standingRuns)
      .values({
        orderId: o.id,
        userId: user.id,
        dueAt: due,
        status: over ? "skipped" : "paying",
        feeUnits: over ? BigInt(0) : o.feeUnits,
        note: over ? "daily cap" : null,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: standingRuns.id });
    if (!run) return "stale";
    if (over)
      await t.update(standingOrders).set({ why: "ceiling" }).where(eq(standingOrders.id, o.id));
    return over ? "ceiling" : "claimed";
  });
}
