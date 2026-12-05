import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { chats, dealClaims, hires, users } from "../db/schema";
import { testDb } from "../test/db";
import type { Drop } from "./drops";
import { dealService } from "./service";

const DROP: Drop = {
  id: "test-drop",
  title: "Fee back",
  detail: "",
  total: 2,
  maxFeeUnits: 50_000n,
  endsAt: new Date(Date.now() + 86_400_000),
};

async function setup(o: { total?: number; drop?: Partial<Drop> } = {}) {
  const db: Db = await testDb();
  const account = async (isDemo = false) => {
    const [u] = await db.insert(users).values({ isDemo }).returning();
    if (!u) throw new Error("no user");
    return u;
  };
  const gifts: [string, bigint][] = [];
  const said: string[] = [];
  const deals = dealService(db, {
    wallets: {
      get: async () =>
        ({ status: "ready", address: "0x000000000000000000000000000000000000bEEF" }) as never,
    },
    chain: {
      gift: async (to, units) => {
        gifts.push([to, units]);
        return "0xpaid";
      },
    },
    chats: {
      add: async (_c, _r, text) => {
        said.push(text);
        return {} as never;
      },
    },
    drops: [{ ...DROP, total: o.total ?? DROP.total, ...o.drop }],
    log: () => {},
  });
  return { db, deals, account, gifts, said };
}

describe("deal drops: one per Face ID account", () => {
  it("an account claims once, and a demo account can't claim", async () => {
    const { deals, account } = await setup();
    const a = await account();
    expect((await deals.claim(a, DROP.id)).status).toBe("claimed");
    await expect(deals.claim(a, DROP.id)).rejects.toThrow(/claimed this one already/);
    await expect(deals.claim(await account(true), DROP.id)).rejects.toThrow(/Face ID wallet/);
    expect((await deals.list(a))[0]).toMatchObject({ left: 1, mine: { status: "claimed" } });
  });

  it("refuses a drop that's all claimed, or over", async () => {
    const one = await setup({ total: 1 });
    const [a, b] = [await one.account(), await one.account()];
    await one.deals.claim(a, DROP.id);
    await expect(one.deals.claim(b, DROP.id)).rejects.toThrow(/All claimed/);
    expect((await one.deals.list(b))[0]).toMatchObject({ left: 0, mine: null });
    const over = await setup({ drop: { endsAt: new Date(Date.now() - 1000) } });
    await expect(over.deals.claim(await over.account(), DROP.id)).rejects.toThrow(/has ended/);
  });

  it("pays back the next booking's fee once its agent is paid, and only once", async () => {
    const { db, deals, account, gifts, said } = await setup();
    const u = await account();
    await deals.claim(u, DROP.id);
    const [chat] = await db.insert(chats).values({ userId: u.id, title: "Goa" }).returning();
    const [hire] = await db
      .insert(hires)
      .values({
        chatId: chat?.id ?? "",
        userId: u.id,
        quoteKey: "k",
        agentName: "SkyHop",
        title: "Air India · BOM → GOI",
        feeUnits: 30_000n,
        status: "released",
      })
      .returning();
    if (!hire) throw new Error("no hire");
    await deals.onReleased(hire);
    await deals.onReleased(hire);
    expect(gifts).toEqual([["0x000000000000000000000000000000000000bEEF", 30_000n]]);
    expect(said[0]).toMatch(/paid back SkyHop's 0\.03 USDC fee/);
    const [c] = await db.select().from(dealClaims).where(eq(dealClaims.userId, u.id));
    expect(c).toMatchObject({ status: "paid", hireId: hire.id, payTx: "0xpaid" });
  });
});
