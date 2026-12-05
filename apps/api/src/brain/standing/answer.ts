import { type Card, type StandingAnswer, standingAnswerText } from "@app/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../../db/client";
import { type StandingOrder, standingOrders, standingRuns } from "../../db/schema";
import type { ConciergeInput, ConciergeReply } from "../types";
import { conditionText } from "./condition";
import { firedText, testUsdc } from "./notify";
import { scheduleText, when } from "./schedule";
import type { StandingStore } from "./store";
import { endReason, type StandingDeps, type TickOutcome, tick } from "./tick";

const holding = new Set<string>(); // one API process: two quick taps can't both answer

/**
 * Checks a Start / Not now from a standing order card before its message is saved, and holds it
 * until `release`. `expired`: it isn't waiting for an answer (or another tap has it). `text`: the
 * words saved as the person's message (ours, not the app's).
 */
export async function claimStanding(
  db: Db,
  userId: string,
  chatId: string,
  a: StandingAnswer,
): Promise<{ expired: boolean; text: string; release: () => void }> {
  const key = `${chatId}:${a.id}`;
  if (holding.has(key)) return { expired: true, text: "", release: () => {} };
  holding.add(key);
  const release = () => holding.delete(key);
  try {
    const [o] = await db
      .select()
      .from(standingOrders)
      .where(
        and(
          eq(standingOrders.id, a.id),
          eq(standingOrders.userId, userId),
          eq(standingOrders.chatId, chatId),
        ),
      );
    const waiting = o?.status === "proposed" || (a.start && o?.status === "paused");
    if (!o || !waiting) return { expired: true, text: "", release };
    return { expired: false, text: standingAnswerText(o.title, a.start), release };
  } catch (err) {
    release();
    throw err;
  }
}

const startedLine = (o: StandingOrder) =>
  `Started. ${o.agentName} checks it ${scheduleText(o)}, ${testUsdc(o.feeUnits)} a run, at most ${o.maxRuns} runs and ${testUsdc(o.budgetUnits)} in all, until ${when(o.endsAt, o.timezone)}.`;

/** The reply to Start, from what its first run did. */
function startReply(o: StandingOrder, out: TickOutcome): { text: string; cards: Card[] } {
  switch (out.kind) {
    case "paid":
      if (out.fired && out.ended === "condition")
        return { text: firedText(o, out), cards: [out.card] };
      if (out.fired)
        return { text: `${startedLine(o)}\n\n${firedText(o, out)}`, cards: [out.card] };
      return {
        text: `${startedLine(o)} ${conditionText(o.condition)}\n\nRight now: ${out.text}.`,
        cards: [out.card],
      };
    case "needs_limit":
      return {
        text: `To start it, approve its limit with Face ID: up to ${testUsdc(out.card.budgetUnits)}, at most ${testUsdc(out.card.capUnits)} a run, only to ${o.agentName}, for ${out.card.hours} hours. Hedera enforces it. It starts as soon as you approve.`,
        cards: [out.card],
      };
    case "failed":
      return {
        text: out.paused
          ? `It couldn't start: ${out.message}. Nothing was charged.`
          : `${startedLine(o)}\n\nThe first check failed (${out.message}). Nothing was charged; it tries again on schedule.`,
        cards: [],
      };
    case "ended":
      return { text: "It has already reached its end, so it wasn't started.", cards: [] };
    case "skipped":
      if (out.why === "quiet" && out.next)
        return {
          text: `${startedLine(o)}\n\nIt's your quiet hours now, so the first report comes at ${when(out.next, o.timezone)}.`,
          cards: [],
        };
      if (out.why === "ceiling")
        return {
          text: `${startedLine(o)}\n\nToday's spending cap for standing orders is used up, so it waits and carries on once the cap allows.`,
          cards: [],
        };
      return { text: "It isn't waiting to start any more.", cards: [] };
  }
}

/** Start: checked again here (the card may be old), then its first run happens right away. */
async function start(
  d: StandingDeps,
  store: StandingStore,
  o: StandingOrder,
  now: Date,
): Promise<{ text: string; cards: Card[] }> {
  if (o.status === "active") return { text: "It's already running.", cards: [] };
  if (o.status !== "proposed" && o.status !== "paused")
    return { text: "That one has ended. Ask me for a new one if you want it again.", cards: [] };
  const stale = now.getTime() - o.createdAt.getTime() > d.limits.proposalMinutes * 60_000;
  if (o.status === "proposed" && stale) {
    await store.stop(o.userId, o.id);
    return {
      text: "That card is more than an hour old, so it wasn't started. Ask me again and I'll make a fresh one.",
      cards: [],
    };
  }
  if ((await store.liveCount(o.userId, o.id)) >= d.limits.maxActive)
    return {
      text: `You already have ${d.limits.maxActive} standing orders running or paused. Stop one first, in Settings or by asking me.`,
      cards: [],
    };
  if (endReason(o, now)) return { text: "It has already reached its end.", cards: [] };
  // The first run is due now (just after an earlier tick of this order, if one had this time).
  const [last] = await d.db
    .select({ at: standingRuns.dueAt })
    .from(standingRuns)
    .where(eq(standingRuns.orderId, o.id))
    .orderBy(desc(standingRuns.dueAt))
    .limit(1);
  const at = last && last.at >= now ? new Date(last.at.getTime() + 1) : now;
  const [row] = await d.db
    .update(standingOrders)
    .set({
      status: "active",
      why: null,
      failures: 0,
      startedAt: o.startedAt ?? now,
      nextRunAt: at,
      updatedAt: now,
    })
    .where(and(eq(standingOrders.id, o.id), inArray(standingOrders.status, ["proposed", "paused"])))
    .returning();
  if (!row) return { text: "It isn't waiting to start any more.", cards: [] };
  const { order, out } = await tick(d, row.id, at.toISOString());
  return startReply(order ?? row, out);
}

/**
 * The turn that answers a standing order card. Deterministic, with no model call: Not now declines
 * it; Start activates it and runs its first check at once, so the person sees the first answer (or
 * the limit to approve with Face ID) right away.
 */
export async function answerStanding(
  d: StandingDeps,
  store: StandingStore,
  input: ConciergeInput,
): Promise<ConciergeReply> {
  const a = input.standingOrder;
  const now = (d.now ?? (() => new Date()))();
  const o = a ? await store.get(input.context.user.id, a.id) : null;
  let said: { text: string; cards: Card[] };
  if (!a || !o || o.chatId !== input.context.chatId)
    said = { text: "That standing order isn't in this chat.", cards: [] };
  else if (!a.start) {
    if (o.status === "proposed") await store.stop(o.userId, o.id);
    said = { text: "OK, I won't start it.", cards: [] };
  } else said = await start(d, store, o, now);
  input.emit({ type: "text", delta: said.text });
  for (const card of said.cards) input.emit({ type: "card", card });
  return { text: said.text, cards: said.cards, userMessageId: input.messageId };
}
