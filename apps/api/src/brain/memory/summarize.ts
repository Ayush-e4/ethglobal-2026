import { and, asc, desc, eq, gt } from "drizzle-orm";
import type { Db } from "../../db/client";
import { chatSummaries, chats, messages } from "../../db/schema";
import { jsonOf, obj, structured } from "../items";
import { getSettings } from "../settings";
import type { Luna } from "../types";
import { recordEmbedding, recordUsage } from "../usage";

export const IDLE_MS = 30 * 60_000;

const INSTRUCTIONS = `Summarize this stretch of a chat between a person and their assistant in 3 to 6 short bullets: what was discussed, what was decided, what is still open. Plain words, no names of tools. Also give up to 5 short topic words.`;
const SCHEMA = obj({
  bullets: { type: "array", items: { type: "string" } },
  topics: { type: "array", items: { type: "string" } },
});

/**
 * `chat.summarize`: once a chat has been quiet for 30 minutes, keep a short episodic summary
 * (for "that thing we discussed"). Returns how many more seconds to wait if it's not idle yet.
 */
export async function summarizeChat(
  d: { db: Db; luna: Luna },
  chatId: string,
  now = new Date(),
): Promise<{ again?: number; saved?: boolean }> {
  const { db, luna } = d;
  const [chat] = await db.select().from(chats).where(eq(chats.id, chatId));
  if (!chat) return {};
  if ((await getSettings(db, chat.userId)).memoryMode === "off") return {};
  const [latest] = await db
    .select()
    .from(messages)
    .where(eq(messages.chatId, chatId))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  if (!latest) return {};
  const idle = now.getTime() - latest.createdAt.getTime();
  if (idle < IDLE_MS - 5 * 60_000) return { again: Math.ceil((IDLE_MS - idle) / 1000) };
  const [prev] = await db
    .select()
    .from(chatSummaries)
    .where(eq(chatSummaries.chatId, chatId))
    .orderBy(desc(chatSummaries.createdAt))
    .limit(1);
  const rows = await db
    .select()
    .from(messages)
    .where(
      and(eq(messages.chatId, chatId), prev ? gt(messages.createdAt, prev.createdAt) : undefined),
    )
    .orderBy(asc(messages.createdAt));
  if (rows.length < 4) return {};
  const transcript = rows
    .map((m) => `${m.role}: ${m.text.slice(0, 700)}`)
    .join("\n")
    .slice(-9000);
  const res = await luna.complete(structured(INSTRUCTIONS, transcript, "summary", SCHEMA, 500));
  await recordUsage(db, { userId: chat.userId, chatId, purpose: "summarize" }, res.usage);
  const out = jsonOf<{ bullets: string[]; topics: string[] }>(res);
  if (!out || out.bullets.length === 0) return {};
  const summary = out.bullets.map((b) => `- ${b}`).join("\n");
  const [embedding] = await luna.embed([summary]);
  void recordEmbedding(db, { userId: chat.userId, chatId }, summary.length);
  await db.insert(chatSummaries).values({
    chatId,
    userId: chat.userId,
    throughMessageId: latest.id,
    summary,
    topics: out.topics.slice(0, 5),
    embedding: embedding ?? null,
  });
  return { saved: true };
}
