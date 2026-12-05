import { eq } from "drizzle-orm";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { MarketAgent } from "../concierge/market";
import { chats, hires, quotes, users } from "../db/schema";
import { testDb } from "../test/db";
import type { HiringConfig } from "./config";
import { HireError } from "./errors";
import { hiringService } from "./service";

const cfg = {
  conciergeKey: generatePrivateKey(),
  demoWallet: { id: "0.0.2", key: "11".repeat(32) },
  registry: "0x0000000000000000000000000000000000000001",
  registryId: "0.0.3",
  network: "testnet",
  mirrorUrl: "http://mirror.invalid",
  caps: { perUser: 250_000n, total: 1_500_000n },
} as unknown as HiringConfig;
const agent = "0x00000000000000000000000000000000000000a1";

async function setup(
  verifyAgent: (a: string) => Promise<string | null>,
  extra: Partial<Parameters<typeof hiringService>[3]> = {},
) {
  const db = await testDb();
  const [user] = await db.insert(users).values({ isDemo: false }).returning();
  const [chat] = await db
    .insert(chats)
    .values({ userId: user?.id ?? "", title: "t" })
    .returning();
  if (!user || !chat) throw new Error("setup");
  const quoteKey = `0x${"ab".repeat(32)}`;
  await db.insert(quotes).values({
    key: quoteKey,
    chatId: chat.id,
    agentName: "StayWise",
    agentAddress: agent,
    endpoint: "http://x",
    feeUnits: 20_000n,
    summary: "A room",
    expiresAt: new Date(Date.now() + 600_000),
  });
  const hiring = hiringService(db, cfg, undefined, { verifyAgent, ...extra });
  return { db, user, chat, quoteKey, hiring };
}

describe("hiring checks the agent's ENS name first", () => {
  it("refuses a hire when the claimed name isn't proven, before anything is saved or paid", async () => {
    const why = "StayWise claims the ENS name x.eth, but it isn't proven to be this agent.";
    const { db, user, chat, quoteKey, hiring } = await setup(async () => why);
    await expect(hiring.hire(user, chat.id, quoteKey)).rejects.toThrow(HireError);
    await expect(hiring.hire(user, chat.id, quoteKey)).rejects.toThrow(why);
    expect(await db.select().from(hires).where(eq(hires.chatId, chat.id))).toHaveLength(0);
  });

  it("refuses a lookup the same way", async () => {
    const { user, chat, hiring } = await setup(async () => "not proven");
    const bank = {
      name: "Bank",
      agent,
      kind: "lookup",
      feeUnits: "1000",
    } as unknown as MarketAgent;
    await expect(hiring.ask(user, chat.id, bank, {})).rejects.toThrow("not proven");
  });

  it("asks about the agent it is about to pay", async () => {
    const seen = vi.fn(async () => "stop here");
    const { user, chat, quoteKey, hiring } = await setup(seen);
    await hiring.hire(user, chat.id, quoteKey).catch(() => {});
    expect(seen).toHaveBeenCalledWith(agent);
  });
});

describe("hiring checks the agent's sealing key against its ENS name", () => {
  it("refuses a hire when the name commits to another key, before anything is saved or paid", async () => {
    const { db, user, chat, quoteKey, hiring } = await setup(async () => null, {
      sealKey: async () => ({ status: "mismatch" as const }),
    });
    await expect(hiring.hire(user, chat.id, quoteKey)).rejects.toThrow(
      /sealing key is not the one/,
    );
    expect(await db.select().from(hires).where(eq(hires.chatId, chat.id))).toHaveLength(0);
  });
});
