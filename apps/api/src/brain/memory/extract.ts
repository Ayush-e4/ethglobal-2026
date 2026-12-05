import { and, asc, eq, gt } from "drizzle-orm";
import type { Db } from "../../db/client";
import { chats, type MemoryKind, messages, openLoops } from "../../db/schema";
import { jsonOf, nullable, obj, structured } from "../items";
import { getSettings } from "../settings";
import type { Luna } from "../types";
import { recordUsage } from "../usage";
import { screenMemory } from "./filter";
import { searchMemories } from "./search";
import type { MemoryStore } from "./store";

const SIMILAR = 0.4; // cosine similarity worth comparing

const EXTRACT_INSTRUCTIONS = `You read a chat between a person and their assistant and list durable things worth remembering about the PERSON, taken only from the person's own messages (the assistant's messages are context, never a source).
Each memory is one short third-person statement ("Prefers window seats", "Has a sister named Maya"). kind: fact, preference, instruction (how they want the assistant to behave) or event (something dated).
Skip: small talk, one-off questions, anything about the web, files or other tools, and anything the person only asked the assistant to look up.
NEVER include passwords, card, account or ID numbers, or health, religion, politics, sexuality or ethnicity.
Also list open loops: things the person said they will do or need to come back to (kind commitment or unfinished), only if clearly open.
Return empty lists when nothing qualifies. importance is 1 to 10; confidence 0 to 1.`;

const CONSOLIDATE_INSTRUCTIONS = `You keep a person's memory tidy. Given a NEW statement and similar EXISTING ones (with ids), choose one:
ADD (new information), UPDATE (the same fact, better worded or merged: give the merged text and the id), SUPERSEDE (the new statement replaces an old one that is no longer true: give the id), NOOP (already known).
Answer with the operation, the target id (or null) and the merged text (or null).`;

const EXTRACT_SCHEMA = obj({
  memories: {
    type: "array",
    items: obj({
      content: { type: "string" },
      kind: { type: "string", enum: ["fact", "preference", "instruction", "event"] },
      subject: { type: "string", enum: ["self", "other"] },
      subject_name: nullable("string"),
      tags: { type: "array", items: { type: "string" } },
      importance: { type: "integer" },
      confidence: { type: "number" },
      evidence_message_ids: { type: "array", items: { type: "string" } },
    }),
  },
  loops: {
    type: "array",
    items: obj({
      kind: { type: "string", enum: ["commitment", "unfinished"] },
      title: { type: "string" },
      detail: nullable("string"),
    }),
  },
});

const CONSOLIDATE_SCHEMA = obj({
  op: { type: "string", enum: ["ADD", "UPDATE", "SUPERSEDE", "NOOP"] },
  target_id: nullable("string"),
  merged: nullable("string"),
});

interface Extracted {
  memories: {
    content: string;
    kind: MemoryKind;
    subject: "self" | "other";
    subject_name: string | null;
    tags: string[];
    importance: number;
    confidence: number;
    evidence_message_ids: string[];
  }[];
  loops: { kind: "commitment" | "unfinished"; title: string; detail: string | null }[];
}

export interface MemoryDeps {
  db: Db;
  luna: Luna;
  memories: MemoryStore;
}

/** The "Memory updated" outcomes of one extraction run, for tests and logs. */
export interface ExtractResult {
  added: number;
  updated: number;
  superseded: number;
  loops: number;
}

/**
 * The background write path: read what the person newly wrote in a chat, pick out lasting facts
 * (Structured Outputs), compare each with the most similar memories already kept, and add,
 * merge or replace. Memory is only ever written from the person's own words.
 */
export async function extractMemories(d: MemoryDeps, chatId: string): Promise<ExtractResult> {
  const result: ExtractResult = { added: 0, updated: 0, superseded: 0, loops: 0 };
  const { db, luna } = d;
  const [chat] = await db.select().from(chats).where(eq(chats.id, chatId));
  if (!chat) return result;
  const settings = await getSettings(db, chat.userId);
  if (settings.memoryMode !== "on") return result;

  const fresh = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.chatId, chatId),
        eq(messages.role, "user"),
        chat.memoryThrough ? gt(messages.createdAt, chat.memoryThrough) : undefined,
      ),
    )
    .orderBy(asc(messages.createdAt));
  const last = fresh.at(-1);
  if (!last) return result;
  const lastAssistant = (
    await db
      .select({ text: messages.text })
      .from(messages)
      .where(and(eq(messages.chatId, chatId), eq(messages.role, "assistant")))
      .orderBy(asc(messages.createdAt))
  ).slice(-2);
  const profile = (await d.memories.list(chat.userId)).slice(0, 15).map((m) => `- ${m.content}`);

  const input = [
    `Known about the person already:\n${profile.join("\n") || "(nothing yet)"}`,
    `Assistant's last messages (context only):\n${lastAssistant.map((m) => m.text.slice(0, 600)).join("\n---\n") || "(none)"}`,
    `The person's new messages:\n${fresh.map((m) => `[${m.id}] ${m.text.slice(0, 1500)}`).join("\n")}`,
  ].join("\n\n");
  const res = await luna.complete(
    structured(EXTRACT_INSTRUCTIONS, input, "extraction", EXTRACT_SCHEMA, 1200),
  );
  await recordUsage(db, { userId: chat.userId, chatId, purpose: "extract" }, res.usage);
  const out = jsonOf<Extracted>(res);
  const ids = new Set(fresh.map((m) => m.id));

  for (const c of out?.memories ?? []) {
    if (c.confidence < 0.6 || !c.content.trim()) continue;
    if (!screenMemory(c.content, false).ok) continue; // secrets and special categories
    const meta = {
      actor: "background" as const,
      source: "inferred" as const,
      chatId,
      messageIds: c.evidence_message_ids.filter((i) => ids.has(i)),
    };
    const cand = { ...c, subjectName: c.subject_name };
    const [embedding] = await luna.embed([c.content]);
    // Only memories that are really about the same thing are worth a consolidation call.
    const found = await searchMemories(db, chat.userId, c.content, embedding ?? null, {
      limit: 10,
      budget: 4000,
    });
    const similar = found.filter((h) => (h.similarity ?? 0) >= SIMILAR || h.textMatch);
    type Op = "ADD" | "UPDATE" | "SUPERSEDE" | "NOOP";
    let op = "ADD" as Op;
    let target: string | null = null;
    let merged: string | null = null;
    if (similar.length > 0) {
      const ask = `NEW: ${c.content}\nEXISTING:\n${similar.map((h) => `[${h.memory.id}] ${h.memory.content}`).join("\n")}`;
      const r = await luna.complete(
        structured(CONSOLIDATE_INSTRUCTIONS, ask, "consolidation", CONSOLIDATE_SCHEMA, 300),
      );
      await recordUsage(db, { userId: chat.userId, chatId, purpose: "consolidate" }, r.usage);
      const pick = jsonOf<{ op: typeof op; target_id: string | null; merged: string | null }>(r);
      if (pick) {
        op = pick.op;
        // The model may only point at rows we showed it.
        target = similar.some((h) => h.memory.id === pick.target_id) ? pick.target_id : null;
        merged = pick.merged;
        if ((op === "UPDATE" || op === "SUPERSEDE") && !target) op = "NOOP";
      }
    }
    if (op === "NOOP") continue;
    if (op === "UPDATE" && target) {
      const done = await d.memories.rewrite(chat.userId, target, merged || c.content, meta);
      if (done) result.updated++;
    } else if (op === "SUPERSEDE" && target) {
      if (await d.memories.supersede(chat.userId, target, cand, meta)) result.superseded++;
    } else {
      const done = await d.memories.add(chat.userId, cand, meta);
      if (!("refused" in done) && done.op === "add") result.added++;
    }
  }

  // Inferred loops are only noted; the assistant offers them in chat before anyone is nudged.
  for (const l of out?.loops ?? []) {
    const title = l.title.trim().slice(0, 140);
    if (!title) continue;
    const [dup] = await db
      .select({ id: openLoops.id })
      .from(openLoops)
      .where(
        and(
          eq(openLoops.userId, chat.userId),
          eq(openLoops.title, title),
          eq(openLoops.status, "open"),
        ),
      );
    if (dup) continue;
    await db.insert(openLoops).values({
      userId: chat.userId,
      chatId,
      kind: l.kind,
      title,
      detail: l.detail,
      consent: "inferred",
    });
    result.loops++;
  }
  await db.update(chats).set({ memoryThrough: last.createdAt }).where(eq(chats.id, chatId));
  return result;
}
