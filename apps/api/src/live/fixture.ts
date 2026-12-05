import type { Db } from "../db/client";
import { chats, hires, marketAgents, messageItems, messages, quotes, users } from "../db/schema";
import { testDb } from "../test/db";

export const AGENT = `0x${"ab".repeat(20)}`;
export const CHILD = `0x${"cd".repeat(20)}`;
export const ESCROW = `0x${"e1".repeat(32)}`;
export const NET = { network: "testnet" as const, topicId: "0.0.7777" };
export const minutes = (n: number) => new Date(Date.now() + n * 60_000);

export async function setup(status: "held" | "delivered" | "released" | "cancelled" = "held") {
  const db: Db = await testDb();
  const [user] = await db.insert(users).values({}).returning();
  if (!user) throw new Error("no user");
  const [chat] = await db.insert(chats).values({ userId: user.id, title: "Goa" }).returning();
  if (!chat) throw new Error("no chat");
  await db.insert(marketAgents).values({
    address: AGENT,
    name: "StayWise",
    skill: "hotels",
    title: "Hotels",
    description: "Books rooms",
    endpoint: "http://localhost:1",
    hederaAccount: "0.0.55",
    erc8004Id: "42",
    feeUnits: 20_000n,
    listingId: crypto.randomUUID(),
  });
  await db.insert(quotes).values({
    key: "0xq1",
    chatId: chat.id,
    agentName: "StayWise",
    agentAddress: AGENT,
    endpoint: "http://localhost:1",
    feeUnits: 20_000n,
    summary: "Park Inn, 2 nights",
    expiresAt: minutes(10),
  });
  const [user1] = await db
    .insert(messages)
    .values({ chatId: chat.id, role: "user", text: "Find me a hotel in Goa" })
    .returning();
  await db.insert(messages).values({
    chatId: chat.id,
    role: "assistant",
    text: "Here you go",
    cards: [
      {
        type: "quotes",
        skill: "hotels",
        reason: "cheapest",
        quotes: [{ key: "0xq1", title: "Park Inn", note: "", feeUnits: "20000", reply: "Book it" }],
      },
    ],
  });
  if (user1)
    await db.insert(messageItems).values([
      {
        chatId: chat.id,
        messageId: user1.id,
        seq: 1,
        itemType: "web_search_call",
        item: { type: "web_search_call", action: { query: "best hotels in Goa" } },
      },
      {
        chatId: chat.id,
        messageId: user1.id,
        seq: 2,
        itemType: "function_call",
        callId: "c1",
        item: { type: "function_call", name: "get_quotes", arguments: '{"skill":"hotels"}' },
      },
      {
        chatId: chat.id,
        messageId: user1.id,
        seq: 3,
        itemType: "function_call",
        callId: "c2",
        item: { type: "function_call", name: "hire", arguments: "{}" }, // shown as the hire itself
      },
    ]);
  const [hire] = await db
    .insert(hires)
    .values({
      chatId: chat.id,
      userId: user.id,
      quoteKey: "0xq1",
      agentName: "StayWise",
      title: "Park Inn, 2 nights",
      feeUnits: 20_000n,
      status,
      escrowId: ESCROW,
      payTx: "0.0.5@1793920154.081520830",
      undoUntil: status === "held" ? minutes(1) : minutes(-1),
      reviewUntil:
        status === "delivered" ? minutes(30) : status === "released" ? minutes(-1) : null,
      bookingRef: status === "held" ? null : "BK-1",
    })
    .returning();
  if (!hire) throw new Error("no hire");
  return { db, user, chat, hire };
}

export const ctx = (db: Db, chatId: string) => ({
  db,
  chatId,
  net: NET,
  registry: "0xregistry",
  now: new Date(),
});
