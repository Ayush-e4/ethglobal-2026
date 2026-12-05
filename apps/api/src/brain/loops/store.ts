import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { Db } from "../../db/client";
import { followups, type LoopStatus, type OpenLoop, openLoops } from "../../db/schema";
import type { JobQueue } from "../queue";
import { nextOccurrence, parseRrule } from "./rrule";

const EVERY: Record<string, number> = { "1h": 60, "6h": 360, "12h": 720, "1d": 1440, "7d": 10080 };
export const MIN_WATCH_MINUTES = 60;

const secondsUntil = (t: Date, now: Date) =>
  Math.max(0, Math.ceil((t.getTime() - now.getTime()) / 1000));

/** Open loops and the follow-ups scheduled for them. All owner-scoped. */
export function loopStore(db: Db, queue: JobQueue, now: () => Date = () => new Date()) {
  async function scheduleFollowup(
    loop: OpenLoop,
    kind: "reminder" | "check_in" | "watch_alert",
    when: Date,
    gate?: Record<string, unknown>,
  ) {
    const [f] = await db
      .insert(followups)
      .values({
        userId: loop.userId,
        openLoopId: loop.id,
        kind,
        scheduledFor: when,
        gate: gate ?? null,
      })
      .returning();
    if (f)
      await queue.send(
        "followup.fire",
        { followupId: f.id },
        { delaySeconds: secondsUntil(when, now()), key: f.id },
      );
    return f;
  }

  return {
    scheduleFollowup,

    async createReminder(
      userId: string,
      chatId: string | null,
      p: { title: string; dueAt: Date; rrule?: string | null },
    ): Promise<OpenLoop | { error: string }> {
      if (Number.isNaN(p.dueAt.getTime())) return { error: "due_at is not a valid time" };
      if (p.dueAt.getTime() < now().getTime() - 60_000) return { error: "due_at is in the past" };
      if (p.rrule && !parseRrule(p.rrule))
        return { error: "unsupported repeat: use FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL" };
      const [loop] = await db
        .insert(openLoops)
        .values({
          userId,
          chatId,
          kind: "reminder",
          title: p.title.slice(0, 140),
          consent: "explicit",
          dueAt: p.dueAt,
          rrule: p.rrule ?? null,
        })
        .returning();
      if (!loop) return { error: "could not save the reminder" };
      await scheduleFollowup(loop, "reminder", p.dueAt);
      return loop;
    },

    async createWatch(
      userId: string,
      chatId: string | null,
      p: { url: string; what: string; every: string },
    ): Promise<OpenLoop | { error: string }> {
      const minutes = EVERY[p.every];
      if (!minutes) return { error: "every must be one of 1h, 6h, 12h, 1d, 7d" };
      let url: URL;
      try {
        url = new URL(p.url);
      } catch {
        return { error: "that is not a valid URL" };
      }
      if (url.protocol !== "https:" && url.protocol !== "http:")
        return { error: "only web pages can be watched" };
      const next = new Date(now().getTime() + 60_000); // the first look sets the baseline
      const [loop] = await db
        .insert(openLoops)
        .values({
          userId,
          chatId,
          kind: "watch",
          title: `Watch ${url.hostname}: ${p.what}`.slice(0, 140),
          consent: "explicit",
          watchSpec: {
            url: url.toString(),
            what: p.what.slice(0, 300),
            everyMinutes: Math.max(MIN_WATCH_MINUTES, minutes),
          },
          nextCheckAt: next,
        })
        .returning();
      if (!loop) return { error: "could not save the watch" };
      await queue.send("watch.check", { loopId: loop.id }, { delaySeconds: 60, key: loop.id });
      return loop;
    },

    /** Open and snoozed loops, due soonest first. */
    list: (userId: string, statuses: LoopStatus[] = ["open", "snoozed"]) =>
      db
        .select()
        .from(openLoops)
        .where(and(eq(openLoops.userId, userId), inArray(openLoops.status, statuses)))
        .orderBy(asc(openLoops.dueAt), asc(openLoops.createdAt)),

    /** Loops due within `hours`, for the turn's context note. */
    dueWithin: (userId: string, hours: number) =>
      db
        .select()
        .from(openLoops)
        .where(
          and(
            eq(openLoops.userId, userId),
            eq(openLoops.status, "open"),
            lte(openLoops.dueAt, new Date(now().getTime() + hours * 3_600_000)),
          ),
        )
        .orderBy(asc(openLoops.dueAt))
        .limit(5),

    async get(userId: string, id: string) {
      const [l] = await db
        .select()
        .from(openLoops)
        .where(and(eq(openLoops.id, id), eq(openLoops.userId, userId)));
      return l ?? null;
    },

    /** done / snooze / cancel (or accept: the person agreed to be checked in on). */
    async update(
      userId: string,
      id: string,
      action: "done" | "snooze" | "cancel" | "accept",
      until?: Date | null,
    ): Promise<OpenLoop | { error: string }> {
      const loop = await this.get(userId, id);
      if (!loop) return { error: "no such loop" };
      const set: Partial<OpenLoop> = { updatedAt: now() };
      if (action === "done") set.status = "done";
      else if (action === "cancel") set.status = "dismissed";
      else if (action === "snooze") {
        const t =
          until && !Number.isNaN(until.getTime()) ? until : new Date(now().getTime() + 86_400_000);
        Object.assign(set, { status: "snoozed", dueAt: t });
      } else {
        Object.assign(set, { consent: "accepted", status: "open" });
      }
      const [row] = await db.update(openLoops).set(set).where(eq(openLoops.id, id)).returning();
      if (!row) return { error: "no such loop" };
      if (action === "done" || action === "cancel")
        await db
          .update(followups)
          .set({ status: "cancelled" })
          .where(and(eq(followups.openLoopId, id), eq(followups.status, "scheduled")));
      if (action === "snooze" && row.dueAt) {
        await db
          .update(followups)
          .set({ status: "cancelled" })
          .where(and(eq(followups.openLoopId, id), eq(followups.status, "scheduled")));
        await scheduleFollowup(row, row.kind === "reminder" ? "reminder" : "check_in", row.dueAt);
      }
      if (action === "accept" && row.kind !== "watch" && row.kind !== "reminder") {
        // A first check-in in two days, unless it already has a time.
        const when = row.dueAt ?? new Date(now().getTime() + 2 * 86_400_000);
        await scheduleFollowup(row, "check_in", when);
      }
      return row;
    },

    /** The next time a repeating reminder is due, after `after`. */
    nextDue(loop: OpenLoop, after: Date): Date | null {
      const rule = loop.rrule ? parseRrule(loop.rrule) : null;
      return rule && loop.dueAt ? nextOccurrence(rule, loop.dueAt, after) : null;
    },
  };
}

export type LoopStore = ReturnType<typeof loopStore>;
