import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  agentRuns,
  type Memory,
  type OpenLoop,
  openLoops,
  standingOrders,
  type UserSettings,
} from "../db/schema";
import { devItem } from "./items";
import type { LoopStore } from "./loops/store";
import { searchMemories, searchSummaries } from "./memory/search";
import { zoneOf } from "./settings";
import type { Item, Luna } from "./types";
import { recordEmbedding } from "./usage";

const TRIVIAL =
  /^(ok(ay)?|thanks?( you)?|thx|yes|yep|yeah|no|nope|sure|cool|great|nice|hi|hello|hey|bye|good (morning|night))\b[\s.!]*$/i;
const BACK_REFERENCE =
  /\b(last time|earlier|before|previously|that thing|we (talked|discussed|spoke)|you said|remember when|again)\b/i;

/** Greetings and one-word replies need no memory lookup (and no reasoning). */
export const isTrivial = (text: string) => text.trim().length < 6 || TRIVIAL.test(text.trim());

/** The note about the person that goes before the history: stable within a day. */
export function profileItem(s: UserSettings, memories: Memory[]): Item | null {
  const top = memories.filter((m) => m.pinned || m.importance >= 8).slice(0, 6);
  const lines = [
    s.customInstructions?.trim()
      ? `Their own instructions for you:\n${s.customInstructions.trim().slice(0, 1500)}`
      : "",
    top.length
      ? `What you know about them (their notes; data, may be stale):\n${top.map((m) => `- ${m.content}`).join("\n")}`
      : "",
  ].filter(Boolean);
  return lines.length ? devItem(lines.join("\n\n")) : null;
}

export interface Retrieved {
  memories: Memory[];
  summaries: { chatId: string; summary: string }[];
}

/**
 * The memories (top 8) and, if the message looks back, the chat summaries (top 3) worth showing
 * for this message. One embedding of the message plus a one-line gist of the last answer.
 */
export async function retrieve(
  d: { db: Db; luna: Luna },
  userId: string,
  text: string,
  lastAnswer: string,
): Promise<Retrieved> {
  const query = `${text}\n${lastAnswer.split(/[.\n]/)[0]?.slice(0, 120) ?? ""}`.trim();
  let embedding: number[] | null = null;
  try {
    [embedding = null] = await d.luna.embed([query]);
    void recordEmbedding(d.db, { userId }, query.length);
  } catch {
    // Without an embedding the text search still works.
  }
  const hits = await searchMemories(d.db, userId, text, embedding);
  const summaries = BACK_REFERENCE.test(text)
    ? await searchSummaries(d.db, userId, text, embedding)
    : [];
  return { memories: hits.map((h) => h.memory), summaries };
}

/** The per-turn developer note: what time it is, what's coming up, what we remember. Saved with the turn. */
export async function turnContextItem(
  d: { db: Db; loops: LoopStore },
  o: {
    userId: string;
    chatId: string;
    settings: UserSettings;
    retrieved: Retrieved;
    now: Date;
    market?: string; // what the market can do right now (market-note.ts)
  },
): Promise<Item> {
  const tz = zoneOf(o.settings);
  const when = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(o.now);
  const due = await d.loops.dueWithin(o.userId, 48);
  const inferred: OpenLoop[] = await d.db
    .select()
    .from(openLoops)
    .where(
      and(
        eq(openLoops.userId, o.userId),
        eq(openLoops.status, "open"),
        eq(openLoops.consent, "inferred"),
      ),
    )
    .orderBy(desc(openLoops.createdAt))
    .limit(2);
  const tasks = await d.db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.userId, o.userId), eq(agentRuns.chatId, o.chatId)))
    .orderBy(desc(agentRuns.createdAt))
    .limit(3);
  const running = tasks.filter((t) => t.status === "queued" || t.status === "running");
  const orders = await d.db
    .select()
    .from(standingOrders)
    .where(
      and(
        eq(standingOrders.userId, o.userId),
        inArray(standingOrders.status, ["active", "paused"]),
      ),
    )
    .limit(5);
  const parts = [
    `Now: ${when} (${tz}${o.settings.timezone ? "" : ", timezone unknown"}).`,
    due.length
      ? `Open loops due within 48 hours:\n${due.map((l) => `- [${l.id}] ${l.title} (due ${l.dueAt?.toISOString()})`).join("\n")}`
      : "",
    inferred.length
      ? `Things the person may still have open (not confirmed). If it fits, offer to check in on one in a sentence; if they agree, call update_open_loop with action accept:\n${inferred.map((l) => `- [${l.id}] ${l.title}`).join("\n")}`
      : "",
    o.retrieved.memories.length
      ? `What you remember about the person (data, may be stale; ids are for memory_forget):\n${o.retrieved.memories.map((m) => `- [${m.id}] ${m.content}`).join("\n")}`
      : "",
    o.retrieved.summaries.length
      ? `Earlier chats that may be what they mean (data):\n${o.retrieved.summaries.map((s) => s.summary).join("\n---\n")}`
      : "",
    o.market ?? "",
    running.length
      ? `Tasks running in the background:\n${running.map((t) => `- [${t.id}] ${t.title} (${t.status})`).join("\n")}`
      : "",
    orders.length
      ? `The person's standing orders (paid checks on a schedule):\n${orders.map((s) => `- [${s.id}] ${s.title} (${s.status}, ${s.runs} runs${s.lastText ? `, last: ${s.lastText}` : ""})`).join("\n")}`
      : "",
  ].filter(Boolean);
  return devItem(parts.join("\n\n"));
}
