import { describe, expect, it } from "vitest";
import { hires, lookups, marketDeliveries, quotes } from "../db/schema";
import { AGENT, minutes, setup } from "../live/fixture";
import type { Earnings } from "./earnings";
import { earningsRoutes } from "./earnings-routes";

const REGISTRY = "0.0.11329685";
const OTHER = `0x${"99".repeat(20)}`;
const esc = (n: number) => `0x${n.toString(16).padStart(2, "0").repeat(32)}`;

async function world() {
  const { db, user, chat, hire } = await setup("released"); // one released hire (fee 20000)
  const hire2 = (over: Partial<typeof hires.$inferInsert>) =>
    db.insert(hires).values({
      chatId: chat.id,
      userId: user.id,
      quoteKey: "0xq1",
      agentName: "StayWise",
      title: "A private title",
      feeUnits: 20_000n,
      status: "held",
      escrowId: esc(2),
      payTx: "0.0.5@1793920154.081520830",
      undoUntil: minutes(-5),
      ...over,
    });
  await hire2({ status: "delivered", escrowId: esc(3), reviewUntil: minutes(20) });
  await hire2({ status: "held", escrowId: esc(4) });
  await hire2({ status: "refunded", escrowId: esc(5) });
  await hire2({ status: "disputed", escrowId: esc(6) });
  await hire2({ status: "cancelled", escrowId: esc(7) });
  await hire2({ status: "failed", escrowId: null, payTx: null }); // never paid: not a job
  // another agent's hire must not count
  await db.insert(quotes).values({
    key: "0xq2",
    chatId: chat.id,
    agentName: "Other",
    agentAddress: OTHER,
    endpoint: "http://localhost:2",
    feeUnits: 99n,
    summary: "x",
    expiresAt: minutes(10),
  });
  await hire2({ quoteKey: "0xq2", feeUnits: 99n, status: "released", escrowId: esc(8) });
  await db.insert(marketDeliveries).values({
    escrowId: hire.escrowId as string,
    status: "delivered",
    agent: AGENT,
    task: "hotels",
    quoteKey: "0xq1",
    signature: "0xsig",
    hcsSeq: 12,
    hcsTx: "0.0.9@1700000000.12",
    createdAt: new Date(hire.createdAt.getTime() + 40_000), // 40 s after the undo window ended
  });
  await db.insert(lookups).values({
    userId: user.id,
    chatId: chat.id,
    agentName: "StayWise",
    agentAddress: AGENT,
    skill: "hotels",
    feeUnits: 1_000n,
    input: {},
    status: "answered",
    payTx: "0.0.5@1.1",
  });
  return db;
}

const get = async (db: Awaited<ReturnType<typeof world>>, path: string) => {
  const app = earningsRoutes(db, { registry: REGISTRY });
  const res = await app.request(path);
  return { res, body: (await res.json()) as Earnings };
};

describe("GET /market/agents/:address/earnings", () => {
  it("adds up one agent's jobs by where their escrow is", async () => {
    const db = await world();
    const { res, body } = await get(db, `/market/agents/${AGENT}/earnings`);
    expect(res.status).toBe(200);
    expect(body.jobs).toEqual({
      total: 6,
      held: 1,
      inReview: 1,
      paid: 1,
      refunded: 1,
      disputed: 1,
      undone: 1,
    });
    expect(body.paidOutUnits).toBe("20000");
    expect(body.heldUnits).toBe("60000"); // working + in review + frozen
    expect(body.refundedUnits).toBe("40000"); // refunded + undone
    expect(body.lookups).toEqual({ answered: 1, earnedUnits: "1000" });
    expect(body.totalEarnedUnits).toBe("21000");
  });

  it("times deliveries from the end of the undo window, and links each job to Hedera", async () => {
    const db = await world();
    const { body } = await get(db, `/market/agents/${AGENT}/earnings`);
    expect(body.avgDeliverSeconds).toBe(40);
    const paid = body.recent.find((j) => j.state === "paid");
    if (!paid) throw new Error("no paid job");
    expect(paid.proofs.map((p) => p.label)).toEqual(
      expect.arrayContaining([
        "Escrow payment",
        "Signed delivery #12",
        "Payout: scheduled by the escrow contract",
      ]),
    );
    expect(
      paid.proofs.some((p) => p.url.includes("hashscan.io/testnet/contract/0.0.11329685")),
    ).toBe(true);
    expect(JSON.stringify(body)).not.toContain("A private title"); // nothing about the buyers
  });

  it("limits the recent jobs, and answers 400 to a bad address and zeros to an unknown agent", async () => {
    const db = await world();
    expect((await get(db, `/market/agents/${AGENT}/earnings?limit=2`)).body.recent).toHaveLength(2);
    expect((await get(db, "/market/agents/nope/earnings")).res.status).toBe(400);
    const none = await get(db, `/market/agents/0x${"12".repeat(20)}/earnings`);
    expect(none.body).toMatchObject({
      jobs: { total: 0 },
      totalEarnedUnits: "0",
      avgDeliverSeconds: null,
      recent: [],
    });
  });
});
