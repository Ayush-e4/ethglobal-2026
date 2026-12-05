import { describe, expect, it } from "vitest";
import { chats, hires, marketDisputes, quotes, users } from "../db/schema";
import { testDb } from "../test/db";
import { fakeTopic } from "../test/topic";
import { disputeRecords } from "./dispute-record";

const AGENT = "0x00000000000000000000000000000000000000a1";

async function setup(isDemo: boolean) {
  const db = await testDb();
  const [u] = await db.insert(users).values({ isDemo }).returning();
  if (!u) throw new Error("no user");
  const [c] = await db.insert(chats).values({ userId: u.id, title: "t" }).returning();
  await db.insert(quotes).values({
    key: "k",
    chatId: c?.id as string,
    agentName: "StayWise",
    agentAddress: AGENT,
    endpoint: "http://a",
    feeUnits: 20_000n,
    summary: "s",
    expiresAt: new Date(Date.now() + 60_000),
  });
  const [h] = await db
    .insert(hires)
    .values({
      chatId: c?.id as string,
      userId: u.id,
      quoteKey: "k",
      agentName: "StayWise",
      title: "t",
      feeUnits: 20_000n,
      escrowId: `0x${"cd".repeat(32)}`,
      status: "delivered",
      demo: isDemo,
    })
    .returning();
  const t = fakeTopic();
  return { db, t, disputes: disputeRecords(db, t.pub), hire: h };
}

describe("reports on the agent's record", () => {
  it("a demo account's report doesn't count against the agent", async () => {
    const { db, t, disputes, hire } = await setup(true);
    await disputes.onDispute(hire as never, "not_found", "open");
    await t.pub.settled();
    expect(await db.select().from(marketDisputes)).toEqual([]);
    expect(t.messages).toEqual([]);
  });

  it("a paying buyer's report does: filed, then settled, both on the public topic", async () => {
    const { db, t, disputes, hire } = await setup(false);
    await disputes.onDispute(hire as never, "not_found", "open");
    await disputes.onSettled(hire as never);
    await t.pub.settled();
    const rows = await db.select().from(marketDisputes);
    expect(rows).toMatchObject([{ agent: AGENT, reason: "not_found", outcome: "refunded" }]);
    expect(t.messages.map((m) => [m.type, m.outcome])).toEqual([
      ["dispute", "open"],
      ["dispute", "refunded"],
    ]);
    expect(rows[0]?.hcsSeq).toBe(2);
  });
});
