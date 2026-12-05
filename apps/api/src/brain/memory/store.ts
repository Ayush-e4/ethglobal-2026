import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import {
  type Memory,
  type MemoryKind,
  type MemoryStatus,
  memories,
  memoryEvents,
} from "../../db/schema";
import { EMBEDDING_MODEL } from "../config";
import type { Luna } from "../types";
import { recordEmbedding } from "../usage";
import { screenMemory } from "./filter";

export interface Candidate {
  content: string;
  kind: MemoryKind;
  subject?: "self" | "other";
  subjectName?: string | null;
  tags?: string[];
  importance?: number;
  confidence?: number;
}

export type Actor = "user" | "chat_tool" | "background";
export interface WriteMeta {
  actor: Actor;
  source: "explicit" | "inferred" | "user_edit";
  status?: Extract<MemoryStatus, "active" | "pending_confirm">;
  chatId?: string | null;
  messageIds?: string[];
}

/** What a write did, for the "Memory updated" notice. */
export interface Change {
  op: "add" | "update" | "supersede" | "delete" | "restore";
  memory: Memory;
}

export const hashOf = (content: string) =>
  createHash("sha256").update(content.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex");

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * All writes to memory. Each one embeds the text, then writes the row and its audit event
 * together, so nothing changes silently. Owner-scoped: every query carries the user id.
 */
export function memoryStore(db: Db, luna: Luna) {
  const embed = async (userId: string, text: string) => {
    const [v] = await luna.embed([text]);
    void recordEmbedding(db, { userId }, text.length);
    return v ?? null;
  };

  async function event(
    tx: Pick<Db, "insert">,
    m: Memory,
    op: Change["op"],
    actor: Actor,
    oldContent: string | null,
  ) {
    await tx.insert(memoryEvents).values({
      memoryId: m.id,
      userId: m.userId,
      op,
      oldContent,
      newContent: op === "delete" ? null : m.content,
      actor,
    });
  }

  return {
    /** Adds a memory (or finds the same one already there). Secrets are refused. */
    async add(
      userId: string,
      c: Candidate,
      meta: WriteMeta,
    ): Promise<Change | { refused: string }> {
      const content = c.content.trim().slice(0, 400);
      if (!content) return { refused: "empty" };
      const screened = screenMemory(content, meta.source === "explicit");
      if (!screened.ok) return { refused: screened.reason };
      const contentHash = hashOf(content);
      const [same] = await db
        .select()
        .from(memories)
        .where(
          and(
            eq(memories.userId, userId),
            eq(memories.contentHash, contentHash),
            eq(memories.status, "active"),
          ),
        );
      if (same) return { op: "update", memory: same };
      const embedding = await embed(userId, content);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(memories)
          .values({
            userId,
            kind: c.kind,
            subject: c.subject ?? "self",
            subjectName: c.subject === "other" ? (c.subjectName ?? null) : null,
            content,
            contentHash,
            tags: (c.tags ?? []).slice(0, 6).map((t) => t.toLowerCase().slice(0, 30)),
            importance: clamp(Math.round(c.importance ?? 5), 1, 10),
            confidence: clamp(c.confidence ?? 1, 0, 1),
            source: meta.source,
            status: meta.status ?? "active",
            sourceChatId: meta.chatId ?? null,
            sourceMessageIds: meta.messageIds ?? [],
            embedding,
            embeddingModel: embedding ? EMBEDDING_MODEL : null,
          })
          .returning();
        if (!row) throw new Error("could not save the memory");
        await event(tx, row, "add", meta.actor, null);
        return { op: "add" as const, memory: row };
      });
    },

    /** Rewrites a memory's text (a merge, or the person's own edit). Pinned rows only by the user. */
    async rewrite(
      userId: string,
      id: string,
      content: string,
      meta: WriteMeta,
    ): Promise<Change | null> {
      const [old] = await db
        .select()
        .from(memories)
        .where(and(eq(memories.id, id), eq(memories.userId, userId)));
      if (!old || old.status === "deleted" || (old.pinned && meta.actor !== "user")) return null;
      if (old.source === "user_edit" && meta.actor === "background") return null;
      const text = content.trim().slice(0, 400);
      const screened = screenMemory(text, meta.source !== "inferred");
      if (!text || !screened.ok) return null;
      const embedding = await embed(userId, text);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(memories)
          .set({
            content: text,
            contentHash: hashOf(text),
            embedding,
            embeddingModel: embedding ? EMBEDDING_MODEL : null,
            source: meta.source === "user_edit" ? "user_edit" : old.source,
            updatedAt: new Date(),
          })
          .where(eq(memories.id, id))
          .returning();
        if (!row) return null;
        await event(tx, row, "update", meta.actor, old.content);
        return { op: "update" as const, memory: row };
      });
    },

    /** The old row is closed (valid_to, superseded_by) and a new one takes its place. */
    async supersede(
      userId: string,
      oldId: string,
      c: Candidate,
      meta: WriteMeta,
    ): Promise<Change | null> {
      const [old] = await db
        .select()
        .from(memories)
        .where(and(eq(memories.id, oldId), eq(memories.userId, userId)));
      if (!old || old.pinned || old.source === "user_edit" || old.status !== "active") return null;
      const added = await this.add(userId, c, meta);
      if ("refused" in added || added.memory.id === old.id) return null;
      await db.transaction(async (tx) => {
        const [closed] = await tx
          .update(memories)
          .set({ status: "superseded", validTo: new Date(), supersededBy: added.memory.id })
          .where(eq(memories.id, oldId))
          .returning();
        if (closed) await event(tx, closed, "supersede", meta.actor, old.content);
      });
      return { op: "supersede", memory: added.memory };
    },

    /** Soft delete: the row stays (status deleted) so Undo can restore it. */
    async remove(userId: string, id: string, actor: Actor): Promise<Change | null> {
      const [old] = await db
        .select()
        .from(memories)
        .where(and(eq(memories.id, id), eq(memories.userId, userId)));
      if (!old || old.status === "deleted") return null;
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(memories)
          .set({ status: "deleted", validTo: new Date(), updatedAt: new Date() })
          .where(eq(memories.id, id))
          .returning();
        if (!row) return null;
        await event(tx, row, "delete", actor, old.content);
        return { op: "delete" as const, memory: row };
      });
    },

    async restore(userId: string, id: string, actor: Actor): Promise<Change | null> {
      const [old] = await db
        .select()
        .from(memories)
        .where(and(eq(memories.id, id), eq(memories.userId, userId)));
      if (!old || old.status !== "deleted") return null;
      // Something else may have taken the same words since: then there is nothing to restore.
      const [clash] = await db
        .select({ id: memories.id })
        .from(memories)
        .where(
          and(
            eq(memories.userId, userId),
            eq(memories.contentHash, old.contentHash),
            eq(memories.status, "active"),
          ),
        );
      if (clash) return null;
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(memories)
          .set({ status: "active", validTo: null, updatedAt: new Date() })
          .where(eq(memories.id, id))
          .returning();
        if (!row) return null;
        await event(tx, row, "restore", actor, null);
        return { op: "restore" as const, memory: row };
      });
    },

    /** Confirms a pending note, or pins/unpins. */
    async patch(
      userId: string,
      id: string,
      p: { pinned?: boolean; confirm?: boolean },
    ): Promise<Memory | null> {
      const set: Partial<Memory> = { updatedAt: new Date() };
      if (p.pinned !== undefined) set.pinned = p.pinned;
      if (p.confirm) set.status = "active";
      const [row] = await db
        .update(memories)
        .set(set)
        .where(
          and(
            eq(memories.id, id),
            eq(memories.userId, userId),
            inArray(memories.status, ["active", "pending_confirm"]),
          ),
        )
        .returning();
      return row ?? null;
    },

    async get(userId: string, id: string): Promise<Memory | null> {
      const [row] = await db
        .select()
        .from(memories)
        .where(and(eq(memories.id, id), eq(memories.userId, userId)));
      return row ?? null;
    },

    list: (userId: string, statuses: MemoryStatus[] = ["active", "pending_confirm"]) =>
      db
        .select()
        .from(memories)
        .where(and(eq(memories.userId, userId), inArray(memories.status, statuses)))
        .orderBy(desc(memories.pinned), desc(memories.updatedAt)),

    /** Notes which memories a reply drew on. */
    async touch(ids: string[]) {
      if (ids.length === 0) return;
      await db
        .update(memories)
        .set({ lastUsedAt: new Date(), useCount: sql`${memories.useCount} + 1` })
        .where(inArray(memories.id, ids));
    },
  };
}

export type MemoryStore = ReturnType<typeof memoryStore>;
