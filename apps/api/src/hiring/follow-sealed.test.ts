import { aadFor, encodePublicKey, sealJson } from "@app/seal";
import { generatePrivateKey } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chats, hires, quotes, users } from "../db/schema";
import { buyerKeys, resultOpener } from "../seal/buyer";
import { testDb } from "../test/db";
import { hireFollower } from "./follow";

afterEach(() => vi.unstubAllGlobals());

const AGENT = "0x00000000000000000000000000000000000000a1";
const ESCROW = `0x${"ab".repeat(32)}`;
const keys = buyerKeys(generatePrivateKey());

async function setup(job: (hireId: string) => unknown, withOpener = true) {
  const db = await testDb();
  const [u] = await db.insert(users).values({ isDemo: true }).returning();
  const [chat] = await db
    .insert(chats)
    .values({ userId: u?.id as string, title: "t" })
    .returning();
  await db.insert(quotes).values({
    key: "k",
    chatId: chat?.id as string,
    agentName: "Scout",
    agentAddress: AGENT,
    endpoint: "http://x",
    feeUnits: 20_000n,
    summary: "A brief",
    expiresAt: new Date(Date.now() + 600_000),
  });
  const [hire] = await db
    .insert(hires)
    .values({
      chatId: chat?.id as string,
      userId: u?.id as string,
      quoteKey: "k",
      agentName: "Scout",
      title: "A brief",
      feeUnits: 20_000n,
      status: "held",
      escrowId: ESCROW,
      jobUrl: "http://agent/jobs/1",
      updatedAt: new Date(Date.now() - 10 * 60_000),
    })
    .returning();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(job(hire?.id as string))),
  );
  const posted: string[] = [];
  const follower = hireFollower(
    db,
    {
      getEscrow: async () => ({ state: "delivered", deliveredAt: 1000n, reviewSeconds: 900 }),
    } as never,
    {
      add: async (_c: string, _r: string, text: string) => {
        posted.push(text);
        return {} as never;
      },
    },
    5000,
    withOpener ? { openSealed: resultOpener(db, keys) } : {},
  );
  return { follower, posted };
}

const sealedJob = (id: string, over: { escrow?: string; agent?: string } = {}) => ({
  status: "delivered",
  bookingId: "brief:0x1",
  sealed: sealJson(
    encodePublicKey(keys.forHire(id).publicKey),
    { result: "The private brief.", reference: "brief-1" },
    aadFor("result", over.agent ?? AGENT, over.escrow ?? ESCROW),
  ),
});

describe("a sealed job's result", () => {
  it("is opened with the hire's own key and shown as the agent's words", async () => {
    const t = await setup((id) => sealedJob(id));
    await t.follower.tick();
    expect(t.posted[0]).toContain("The private brief.");
  });

  it("is never shown when it was sealed for another job or agent, or the key is not ours", async () => {
    for (const bad of [
      (id: string) => sealedJob(id, { escrow: `0x${"cd".repeat(32)}` }),
      (id: string) => sealedJob(id, { agent: "0x00000000000000000000000000000000000000b2" }),
      () => ({
        status: "delivered",
        bookingId: "x",
        sealed: sealJson(
          encodePublicKey(buyerKeys(generatePrivateKey()).forHire("z").publicKey),
          { result: "Not for us." },
          aadFor("result", AGENT, ESCROW),
        ),
      }),
    ]) {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const t = await setup(bad);
      await t.follower.tick();
      expect(t.posted.join(" ")).not.toContain("private brief");
      expect(t.posted.join(" ")).not.toContain("Not for us");
    }
  });

  it("a job with no sealed part is read as before", async () => {
    const t = await setup(() => ({ status: "delivered", bookingId: "x", result: "Plain brief." }));
    await t.follower.tick();
    expect(t.posted[0]).toContain("Plain brief.");
  });
});
