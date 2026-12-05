import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createSession } from "../auth/session";
import type { Db } from "../db/client";
import { chats, hires, marketRatings, quotes, users } from "../db/schema";
import { testDb } from "../test/db";
import { fakeTopic } from "../test/topic";
import { ratingRoutes } from "./rating-routes";
import { hireRatings } from "./ratings";

const PRICEGUARD = `0x${"ab".repeat(20)}`;
type View = { canRate?: boolean; rating?: { score: number; record: string | null } | null };

async function setup(o: { topicFails?: boolean } = {}) {
  const db: Db = await testDb();
  const t = fakeTopic({ fails: o.topicFails });
  const feedback = vi.fn(async () => "0xfeedback" as `0x${string}`);
  const ratings = hireRatings(db, { pub: t.pub, alsoTo: feedback });
  const app = ratingRoutes(db, ratings, t.pub);

  let n = 0;
  /** An account with a chat and a PriceGuard hire (delivered, unless said otherwise). */
  const account = async (a: { status?: "held" } = {}) => {
    const [user] = await db.insert(users).values({}).returning();
    if (!user) throw new Error("no user");
    const [chat] = await db.insert(chats).values({ userId: user.id, title: "Goa" }).returning();
    if (!chat) throw new Error("no chat");
    const key = `0x${(++n).toString(16).padStart(64, "0")}`;
    await db.insert(quotes).values({
      key,
      chatId: chat.id,
      agentName: "PriceGuard",
      agentAddress: PRICEGUARD,
      endpoint: "http://localhost:8802",
      feeUnits: 50_000n,
      summary: "Park Inn · Goa",
      expiresAt: new Date(),
    });
    const [hire] = await db
      .insert(hires)
      .values({
        chatId: chat.id,
        userId: user.id,
        quoteKey: key,
        agentName: "PriceGuard",
        title: "Park Inn · Goa",
        feeUnits: 50_000n,
        status: a.status ?? "delivered",
        escrowId: `0x${n.toString(16).padStart(64, "e")}`,
      })
      .returning();
    if (!hire) throw new Error("no hire");
    const cookie = `app_session=${await createSession(db, user.id)}`;
    return { user, hire, path: `/chats/${chat.id}/hires/${hire.id}/rating`, cookie };
  };
  const call = async (path: string, cookie: string, body?: unknown) => {
    const res = await app.request(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Cookie: cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as View & { error?: string } };
  };
  return { db, t, feedback, call, account, ratings };
}

describe("ratings from the people who paid", () => {
  it("the buyer of a delivered hire rates it: saved, on the public topic, then ERC-8004", async () => {
    const { call, account, t, feedback, db } = await setup();
    const a = await account();
    expect((await call(a.path, a.cookie)).json).toEqual({ canRate: true, rating: null });
    const r = await call(a.path, a.cookie, { score: 4 });
    expect(r.status).toBe(200);
    expect(r.json.rating?.score).toBe(4);
    await t.pub.settled();
    await vi.waitFor(() => expect(feedback).toHaveBeenCalled());
    // Only the agent, the job and the score go public: never who rated it.
    expect(t.messages).toEqual([
      { v: 1, type: "rating", agent: PRICEGUARD, job: a.hire.escrowId, score: 4 },
    ]);
    expect(feedback).toHaveBeenCalledWith(
      expect.objectContaining({
        score: 4,
        recordUrl: "https://hashscan.io/testnet/transaction/0.0.9@1700000000.1",
      }),
    );
    const view = await call(a.path, a.cookie);
    expect(view.json.rating).toEqual({
      score: 4,
      record: "https://hashscan.io/testnet/transaction/0.0.9@1700000000.1",
    });
    await vi.waitFor(async () => {
      const [row] = await db.select().from(marketRatings);
      expect(row?.erc8004Tx).toBe("0xfeedback");
    });
  });

  it("one rating per hire: rating it again replaces it", async () => {
    const { call, account, db, t } = await setup();
    const a = await account();
    await call(a.path, a.cookie, { score: 2 });
    await call(a.path, a.cookie, { score: 5 });
    await t.pub.settled();
    const rows = await db.select().from(marketRatings);
    expect(rows.map((r) => r.score)).toEqual([5]);
    expect(t.messages.map((m) => m.score)).toEqual([2, 5]);
  });

  it("not before the job is done, not someone else's hire, and 1 to 5 only", async () => {
    const { call, account } = await setup();
    const held = await account({ status: "held" });
    expect((await call(held.path, held.cookie)).json.canRate).toBe(false);
    expect((await call(held.path, held.cookie, { score: 5 })).status).toBe(409);
    const mine = await account();
    const other = await account();
    expect((await call(mine.path, other.cookie, { score: 5 })).status).toBe(404);
    expect((await call(mine.path, mine.cookie, { score: 6 })).status).toBe(400);
    expect((await call(mine.path, "", { score: 3 })).status).toBe(401);
  });

  it("if Hedera is down the rating still counts; it just has no public link yet", async () => {
    const { call, account, db, t, feedback } = await setup({ topicFails: true });
    const a = await account();
    const r = await call(a.path, a.cookie, { score: 3 });
    expect(r.json.rating).toEqual({ score: 3, record: null });
    await t.pub.settled();
    const [row] = await db.select().from(marketRatings).where(eq(marketRatings.hireId, a.hire.id));
    expect(row).toMatchObject({ score: 3, hcsSeq: null });
    await vi.waitFor(() =>
      expect(feedback).toHaveBeenCalledWith(expect.objectContaining({ recordUrl: null })),
    );
  });
});
