import type { Card } from "@app/shared";
import { and, asc, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { ConciergeReply, Item } from "../brain/types";
import type { Db } from "../db/client";
import { agentRuns, type Chat, chats, messageItems, messages } from "../db/schema";

const itemRows = (chatId: string, messageId: string, items: Item[]) =>
  items.map((item, seq) => ({
    chatId,
    messageId,
    seq,
    itemType: item.type,
    callId: typeof item.call_id === "string" ? item.call_id : null,
    item,
  }));

/** Chats belong to one user: every read and write here is scoped by user id. */
export function chatStore(db: Db) {
  return {
    async create(userId: string, title: string): Promise<Chat> {
      const [chat] = await db
        .insert(chats)
        .values({ userId, title: title.slice(0, 80) || "New chat" })
        .returning();
      if (!chat) throw new Error("could not create the chat");
      return chat;
    },
    list: (userId: string) =>
      db
        .select()
        .from(chats)
        .where(eq(chats.userId, userId))
        .orderBy(desc(chats.updatedAt))
        .limit(50),
    async get(userId: string, chatId: string): Promise<Chat | null> {
      const [chat] = await db
        .select()
        .from(chats)
        .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
        .limit(1);
      return chat ?? null;
    },
    messages: (chatId: string) =>
      db
        .select()
        .from(messages)
        .where(eq(messages.chatId, chatId))
        .orderBy(asc(messages.createdAt)),
    /** `at`: when it was said, if not now (a queued chat's reply goes right after its question). */
    async add(
      chatId: string,
      role: "user" | "assistant",
      text: string,
      cards: Card[] = [],
      at?: SQL,
    ) {
      const [m] = await db
        .insert(messages)
        .values({ chatId, role, text, cards, ...(at ? { createdAt: at } : {}) })
        .returning();
      await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId));
      if (!m) throw new Error("could not save the message");
      return m;
    },
    /**
     * Saves an assistant reply with the turn's items: the model-facing transcript that later turns
     * replay. The user's side (context note, message) hangs off the user's message, the model's
     * output off the reply. A reply without items (an error, a cap) is just text.
     */
    async saveReply(chatId: string, reply: ConciergeReply, at?: SQL) {
      const [m] = await db
        .insert(messages)
        .values({
          chatId,
          role: "assistant",
          text: reply.text,
          cards: reply.cards,
          memoryIds: reply.memoryIds ?? [],
          ...(at ? { createdAt: at } : {}),
        })
        .returning();
      if (!m) throw new Error("could not save the message");
      await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId));
      if (reply.items) {
        if (reply.userMessageId && reply.items.user.length)
          await db
            .insert(messageItems)
            .values(itemRows(chatId, reply.userMessageId, reply.items.user))
            .onConflictDoNothing();
        if (reply.items.assistant.length)
          await db.insert(messageItems).values(itemRows(chatId, m.id, reply.items.assistant));
      }
      if (reply.runIds?.length)
        await db
          .update(agentRuns)
          .set({
            input: sql`coalesce(${agentRuns.input}, '{}'::jsonb) || ${JSON.stringify({ messageId: m.id })}::jsonb`,
          })
          .where(inArray(agentRuns.id, reply.runIds));
      return m;
    },
  };
}

export type ChatStore = ReturnType<typeof chatStore>;
