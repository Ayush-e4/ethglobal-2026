import type { Card } from "@app/shared";
import { and, desc, eq, gt, gte, ne, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { chats, followups, messages, openLoops } from "../../db/schema";
import { jsonOf, nullable, obj, structured } from "../items";
import type { JobQueue } from "../queue";
import { getSettings, zoneOf } from "../settings";
import type { Luna } from "../types";
import { recordUsage } from "../usage";
import { loopStore } from "./store";
import { isQuiet, quietEnds } from "./time";

export const GATE_CONFIDENCE = 0.7;
export const MAX_NUDGES_PER_LOOP = 3;
const COOLDOWN_MS = 48 * 3_600_000;

/** Tells the person outside the app (Telegram), if they linked it. True if it went out. */
export type Notify = (userId: string, chatId: string, text: string) => Promise<boolean>;

export interface FollowupDeps {
  db: Db;
  luna: Luna;
  queue: JobQueue;
  notify?: Notify;
  now?: () => Date;
}

const GATE_INSTRUCTIONS = `You decide whether a helpful assistant should send one short, unprompted check-in about something a person left open. Send only if it is genuinely useful now, not nagging, and not already resolved by the recent conversation. If you send, write the message (one or two friendly sentences, no pressure). Return send, a confidence from 0 to 1, a short reason, and the draft (empty if not sending).`;
const GATE_SCHEMA = obj({
  send: { type: "boolean" },
  confidence: { type: "number" },
  reason: { type: "string" },
  draft: nullable("string"),
});
export type Gate = {
  send: boolean;
  confidence: number;
  reason: string;
  draft: string | null;
};

/** Puts an unprompted message in the loop's chat (or the latest one) and, if linked, Telegram. */
export async function deliver(
  d: Pick<FollowupDeps, "db" | "notify">,
  userId: string,
  chatId: string | null,
  text: string,
  runId?: string,
  cards: Card[] = [], // shown in the app; Telegram gets the text
) {
  const { db } = d;
  if (!chatId) {
    const [latest] = await db
      .select()
      .from(chats)
      .where(eq(chats.userId, userId))
      .orderBy(desc(chats.updatedAt))
      .limit(1);
    chatId = latest?.id ?? null;
  }
  if (!chatId) {
    const [made] = await db.insert(chats).values({ userId, title: "Assistant" }).returning();
    chatId = made?.id ?? null;
  }
  if (!chatId) throw new Error("no chat to deliver to");
  const [msg] = await db
    .insert(messages)
    .values({ chatId, role: "assistant", text, cards, followup: true, runId: runId ?? null })
    .returning();
  await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId));
  const told = d.notify ? await d.notify(userId, chatId, text).catch(() => false) : false;
  return {
    chatId,
    messageId: msg?.id ?? null,
    channel: told ? ("telegram" as const) : ("in_app" as const),
  };
}

/**
 * `followup.fire`: a planned message comes due. Reminders the person asked for always go out.
 * Everything else has to pass the rules: consent, proactive level, quiet hours, at most
 * `max_nudges_per_day` a day, a 48 h cooldown (doubled after each ignore), three per loop, and a
 * gate call that must be at least 70% sure.
 */
export async function fireFollowup(d: FollowupDeps, followupId: string): Promise<string> {
  const { db, luna, queue } = d;
  const now = (d.now ?? (() => new Date()))();
  const [f] = await db.select().from(followups).where(eq(followups.id, followupId));
  if (f?.status !== "scheduled") return "gone";
  const [loop] = f.openLoopId
    ? await db.select().from(openLoops).where(eq(openLoops.id, f.openLoopId))
    : [];
  const finish = async (
    status: "sent" | "skipped" | "cancelled",
    outcome: string,
    extra: Partial<typeof f> = {},
  ) => {
    await db
      .update(followups)
      .set({ status, outcome, ...extra })
      .where(eq(followups.id, f.id));
    return outcome;
  };
  const later = async (when: Date, why: string) => {
    await db
      .update(followups)
      .set({ scheduledFor: when, outcome: why })
      .where(eq(followups.id, f.id));
    await queue.send(
      "followup.fire",
      { followupId: f.id },
      {
        delaySeconds: Math.ceil((when.getTime() - now.getTime()) / 1000),
        key: `${f.id}:${when.getTime()}`,
      },
    );
    return why;
  };
  if (loop && (loop.status === "done" || loop.status === "dismissed" || loop.status === "expired"))
    return finish("cancelled", "already_resolved");

  const s = await getSettings(db, f.userId);
  const store = loopStore(db, queue, () => now);

  if (f.kind === "reminder") {
    const said = await deliver(
      d,
      f.userId,
      loop?.chatId ?? null,
      `Reminder: ${loop?.title ?? "something you asked me to remind you of"}`,
    );
    if (loop) {
      const next = store.nextDue(
        loop,
        new Date(Math.max(now.getTime(), loop.dueAt?.getTime() ?? 0)),
      ); // a reminder fires at or after its time
      if (next) {
        await db
          .update(openLoops)
          .set({ dueAt: next, status: "open", updatedAt: now })
          .where(eq(openLoops.id, loop.id));
        await store.scheduleFollowup({ ...loop, dueAt: next }, "reminder", next);
      } else
        await db
          .update(openLoops)
          .set({ status: "done", updatedAt: now })
          .where(eq(openLoops.id, loop.id));
    }
    return finish("sent", "reminder_sent", { messageId: said.messageId, channel: said.channel });
  }

  const tz = zoneOf(s);
  if (isQuiet(now, tz, s.quietStart, s.quietEnd))
    return later(quietEnds(now, tz, s.quietStart, s.quietEnd), "quiet_hours");
  if (f.kind === "check_in") {
    if (s.proactiveLevel === "off") return finish("skipped", "proactive_off");
    if (!loop || loop.consent === "inferred") return finish("skipped", "no_consent");
  }
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(followups)
    .where(
      and(
        eq(followups.userId, f.userId),
        eq(followups.status, "sent"),
        ne(followups.kind, "reminder"),
        gte(followups.scheduledFor, new Date(now.getTime() - 86_400_000)),
      ),
    );
  if (n >= s.maxNudgesPerDay) {
    // A watch alert was asked for: it waits. A check-in is only nice to have: it's dropped.
    return f.kind === "watch_alert"
      ? later(new Date(now.getTime() + 12 * 3_600_000), "daily_cap")
      : finish("skipped", "daily_cap");
  }

  let text: string | null = null;
  let gate: Gate | null = null;
  if (f.kind === "check_in" && loop) {
    if (loop.nudgeCount >= MAX_NUDGES_PER_LOOP) {
      await db.update(openLoops).set({ status: "expired" }).where(eq(openLoops.id, loop.id));
      return finish("skipped", "nudge_limit");
    }
    // Did the last nudge get any reply? If not, that's an ignore, and the wait doubles.
    let ignored = loop.ignoredCount;
    if (loop.lastNudgedAt && loop.chatId) {
      const [reply] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.chatId, loop.chatId),
            eq(messages.role, "user"),
            gt(messages.createdAt, loop.lastNudgedAt),
          ),
        )
        .limit(1);
      if (!reply) ignored++;
    }
    const cooldown = COOLDOWN_MS * 2 ** ignored;
    if (loop.lastNudgedAt && now.getTime() - loop.lastNudgedAt.getTime() < cooldown) {
      await db.update(openLoops).set({ ignoredCount: ignored }).where(eq(openLoops.id, loop.id));
      return later(new Date(loop.lastNudgedAt.getTime() + cooldown), "cooldown");
    }
    const recent = loop.chatId
      ? (
          await db
            .select({ role: messages.role, text: messages.text })
            .from(messages)
            .where(eq(messages.chatId, loop.chatId))
            .orderBy(desc(messages.createdAt))
            .limit(6)
        ).reverse()
      : [];
    const ask = `Open loop: ${loop.title}\n${loop.detail ?? ""}\nNow: ${now.toISOString()} (${tz})\nRecent chat:\n${recent.map((m) => `${m.role}: ${m.text.slice(0, 300)}`).join("\n") || "(none)"}`;
    const res = await luna.complete(structured(GATE_INSTRUCTIONS, ask, "gate", GATE_SCHEMA, 300));
    await recordUsage(db, { userId: f.userId, chatId: loop.chatId, purpose: "gate" }, res.usage);
    gate = jsonOf<Gate>(res);
    await db.update(openLoops).set({ ignoredCount: ignored }).where(eq(openLoops.id, loop.id));
    if (!gate?.send || gate.confidence < GATE_CONFIDENCE || !gate.draft?.trim())
      return finish("skipped", "gate_declined", { gate: gate ?? { error: "no answer" } });
    text = gate.draft.trim();
  } else if (f.kind === "watch_alert") {
    text =
      (f.gate as { draft?: string } | null)?.draft ??
      loop?.title ??
      "A page you're watching changed.";
  }
  if (!text) return finish("skipped", "nothing_to_say");
  const said = await deliver(d, f.userId, loop?.chatId ?? null, text);
  if (loop && f.kind === "check_in") {
    await db
      .update(openLoops)
      .set({ nudgeCount: loop.nudgeCount + 1, lastNudgedAt: now, updatedAt: now })
      .where(eq(openLoops.id, loop.id));
    if (loop.nudgeCount + 1 < MAX_NUDGES_PER_LOOP)
      await store.scheduleFollowup(
        loop,
        "check_in",
        new Date(now.getTime() + COOLDOWN_MS * 2 ** loop.ignoredCount),
      );
  }
  return finish("sent", "sent", {
    messageId: said.messageId,
    channel: said.channel,
    ...(gate ? { gate } : {}),
  });
}
