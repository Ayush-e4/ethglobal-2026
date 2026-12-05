import { type ListingRecord, signRecord, verifyRecord } from "@app/records";
import { eq } from "drizzle-orm";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { marketOf } from "../concierge/market";
import type { Db } from "../db/client";
import { lookups } from "../db/lookup-schema";
import { chats, hires, marketAgents, marketReceipts, quotes, users } from "../db/schema";
import { testDb } from "../test/db";
import { fakeTopic } from "../test/topic";
import { marketReads } from "./reads";
import { recordRoutes } from "./routes";
import { marketRecords } from "./store";

const agent = privateKeyToAccount(generatePrivateKey());
const AGENT = agent.address.toLowerCase();
const ESCROW = `0x${"e5".repeat(32)}`;
const QUOTE = `0x${"ab".repeat(32)}`;
const now = () => Math.floor(Date.now() / 1000);
const listing = (over: Partial<ListingRecord> = {}): ListingRecord => ({
  agent: agent.address,
  name: "StayWise",
  skill: "hotels",
  title: "Book a room",
  description: "Books rooms",
  endpoint: "https://heyshikigami.example/a/staywise",
  hederaAccount: "0.0.42",
  feeUnits: "20000",
  issuedAt: now() - 60,
  ...over,
});

async function setup(
  escrowOf?: Parameters<typeof marketRecords>[2] extends infer H
    ? H extends { escrowOf?: infer E }
      ? E
      : never
    : never,
) {
  const db: Db = await testDb();
  const t = fakeTopic();
  const records = marketRecords(db, t.pub, { escrowOf });
  const app = recordRoutes(records, t.pub);
  const send = async (path: string, body: unknown) => {
    const res = await app.request(`/market/records/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, string> };
  };
  return { db, t, records, send, app };
}

/** A paid hire of the agent, as the app records it when the fee is held. */
async function hireOf(db: Db) {
  const [u] = await db.insert(users).values({}).returning();
  const [c] = await db
    .insert(chats)
    .values({ userId: u?.id as string, title: "Goa" })
    .returning();
  await db.insert(quotes).values({
    key: QUOTE,
    chatId: c?.id as string,
    agentName: "StayWise",
    agentAddress: AGENT,
    endpoint: "http://a",
    feeUnits: 20_000n,
    summary: "s",
    expiresAt: new Date(),
  });
  await db.insert(hires).values({
    chatId: c?.id as string,
    userId: u?.id as string,
    quoteKey: QUOTE,
    agentName: "StayWise",
    title: "t",
    feeUnits: 20_000n,
    escrowId: ESCROW,
    status: "held",
  });
}

describe("an agent's signed listing", () => {
  it("is kept, read by the market, and put on the public topic with its digest", async () => {
    const { db, t, send } = await setup();
    const signed = await signRecord(agent, "listing", listing());
    expect(await send("listing", signed)).toEqual({ status: 201, json: { status: "listed" } });
    await t.pub.settled();
    expect(t.messages[0]).toMatchObject({
      v: 1,
      type: "listing",
      agent: AGENT,
      feeUnits: "20000",
      sig: signed.signature,
    });
    const reads = marketReads(db);
    const [a] = await marketOf(reads).all();
    expect(a).toMatchObject({ name: "StayWise", agent: AGENT, feeUnits: "20000", kind: "booking" });
    expect(a?.listingOnTopic).toEqual({ seq: 1, tx: "0.0.9@1700000000.1" });
    // Anyone can check what we serve against what the agent signed.
    const served = await reads.signedListing(AGENT);
    expect(served?.digest).toBe(t.messages[0]?.digest);
    expect(
      await verifyRecord("listing", served?.record, served?.signature as string),
    ).not.toBeNull();
  });

  it("unchanged at the next start: nothing new is written; a change is", async () => {
    const { db, t, send } = await setup();
    await send("listing", await signRecord(agent, "listing", listing()));
    const again = await send(
      "listing",
      await signRecord(agent, "listing", listing({ issuedAt: now() })),
    );
    expect(again.json).toEqual({ status: "unchanged" });
    const changed = await signRecord(
      agent,
      "listing",
      listing({ feeUnits: "30000", issuedAt: now() }),
    );
    expect((await send("listing", changed)).json).toEqual({ status: "listed" });
    await t.pub.settled();
    expect(t.messages.map((m) => m.feeUnits)).toEqual(["20000", "30000"]);
    const [row] = await db.select().from(marketAgents).where(eq(marketAgents.address, AGENT));
    expect(row?.feeUnits).toBe(30_000n);
  });

  it("refuses another key's signature, an older listing, and a bad record", async () => {
    const { send } = await setup();
    const forged = await signRecord(agent, "listing", listing());
    const other = privateKeyToAccount(generatePrivateKey());
    const theirs = await signRecord(other, "listing", { ...listing(), agent: other.address });
    expect((await send("listing", { ...forged, signature: theirs.signature })).status).toBe(403);
    await send("listing", await signRecord(agent, "listing", listing({ issuedAt: now() })));
    const older = await signRecord(
      agent,
      "listing",
      listing({ feeUnits: "1", issuedAt: now() - 600 }),
    );
    expect((await send("listing", older)).status).toBe(409);
    expect(
      (await send("listing", { record: { agent: AGENT }, signature: forged.signature })).status,
    ).toBe(400);
    expect((await send("listing", null)).status).toBe(400);
    const extra = await signRecord(agent, "listing", listing({ issuedAt: now() }));
    const padded = { ...extra.record, note: "x" };
    expect((await send("listing", { record: padded, signature: extra.signature })).status).toBe(
      400,
    );
  });
});

describe("who a job is for", () => {
  it("keeps a listing with no guest field apart from one with guest: []", async () => {
    const { db, send } = await setup();
    const reads = marketReads(db);
    // No guest field: the job needs nobody's details, so nobody is asked who it's for.
    await send("listing", await signRecord(agent, "listing", listing()));
    expect((await marketOf(reads).all())[0]?.guestFields).toBeUndefined();
    // guest: [] books in someone's name (name, email, phone): the buyer is asked who it's for.
    const named = listing({ guest: [], issuedAt: now() - 30 });
    await send("listing", await signRecord(agent, "listing", named));
    expect((await marketOf(reads).all())[0]?.guestFields).toEqual([]);
  });
});

describe("an agent's signed delivery", () => {
  const delivery = { agent: agent.address, job: ESCROW, task: "t-1", quote: QUOTE };

  it("counts only for a hire of that agent we know, once", async () => {
    const { db, t, send } = await setup();
    const signed = await signRecord(agent, "delivery", { ...delivery, status: "delivered" });
    expect((await send("delivery", signed)).status).toBe(404); // nobody paid for that job
    await hireOf(db);
    expect((await send("delivery", signed)).json).toEqual({ status: "recorded" });
    expect((await send("delivery", signed)).json).toEqual({ status: "already" });
    await t.pub.settled();
    // The full record and its signature: anyone can check it from the topic alone.
    const { v: _v, type, sig, ...record } = t.messages[0] as Record<string, unknown>;
    expect(type).toBe("delivery");
    expect(await verifyRecord("delivery", record, sig as string)).not.toBeNull();
    expect((await marketReads(db).delivered()).get(AGENT)).toBe(1);
  });

  it("not from another key, and not for another quote", async () => {
    const { db, send } = await setup();
    await hireOf(db);
    const other = privateKeyToAccount(generatePrivateKey());
    const signed = await signRecord(agent, "delivery", { ...delivery, status: "refunded" });
    const theirs = await signRecord(other, "delivery", {
      ...delivery,
      agent: other.address,
      status: "refunded",
    });
    expect((await send("delivery", { ...signed, signature: theirs.signature })).status).toBe(403);
    const wrong = await signRecord(agent, "delivery", {
      ...delivery,
      quote: `0x${"cd".repeat(32)}`,
      status: "refunded",
    });
    expect((await send("delivery", wrong)).status).toBe(409);
  });
});

describe("a lookup agent's record", () => {
  const RESULT = `0x${"77".repeat(32)}`;
  const ZERO = `0x${"00".repeat(32)}`;
  const delivery = {
    agent: agent.address,
    job: ESCROW,
    task: "uniswap-price",
    quote: ZERO,
    status: "delivered" as const,
    resultHash: RESULT,
  };
  const escrow = (over: object = {}) =>
    vi.fn(async () => ({ payee: agent.address, state: "delivered", resultHash: RESULT, ...over }));

  it("counts an escrowed lookup it delivered, checked on Hedera, and paid direct answers too", async () => {
    const { db, send } = await setup(escrow());
    await send("listing", await signRecord(agent, "listing", listing({ kind: "lookup" })));
    const signed = await signRecord(agent, "delivery", delivery);
    expect((await send("delivery", signed)).json).toEqual({ status: "recorded" });
    expect((await send("delivery", signed)).json).toEqual({ status: "already" });
    // Two direct paid answers (one more, unpaid or unanswered, doesn't count).
    const [u] = await db.insert(users).values({}).returning();
    const [c] = await db
      .insert(chats)
      .values({ userId: u?.id as string, title: "x" })
      .returning();
    const row = {
      userId: u?.id as string,
      chatId: c?.id as string,
      agentName: "Uniswap Price",
      agentAddress: AGENT,
      skill: "uniswap-price",
      feeUnits: 1000n,
      input: {},
    };
    await db.insert(lookups).values([
      { ...row, status: "answered", payTx: "0.0.1@1.1" },
      { ...row, status: "answered", payTx: "0.0.1@1.2" },
      { ...row, status: "failed" },
      { ...row, status: "asked" },
    ]);
    expect((await marketReads(db).delivered()).get(AGENT)).toBe(3); // 1 escrowed + 2 direct
  });

  it("refuses what Hedera doesn't back, and a booking agent's escrow with no hire", async () => {
    for (const over of [
      { payee: `0x${"11".repeat(20)}` }, // paid to someone else
      { state: "held" }, // not delivered
      { state: "refunded" },
      { resultHash: `0x${"88".repeat(32)}` }, // another answer
    ]) {
      const { send, db } = await setup(escrow(over));
      await send("listing", await signRecord(agent, "listing", listing({ kind: "lookup" })));
      expect((await send("delivery", await signRecord(agent, "delivery", delivery))).status).toBe(
        404,
      );
      expect((await marketReads(db).delivered()).get(AGENT) ?? 0).toBe(0);
    }
    const { send } = await setup(escrow());
    await send("listing", await signRecord(agent, "listing", listing())); // a booking agent
    expect((await send("delivery", await signRecord(agent, "delivery", delivery))).status).toBe(
      404,
    );
  });
});

describe("receipts and the topic", () => {
  it("every payment once, pointing at its Hedera transaction", async () => {
    const { db, t, records, app } = await setup();
    const r = {
      job: ESCROW,
      task: "lookup-1234abcd",
      mandateId: "7",
      payer: "0.0.100",
      payTo: "0.0.200",
      amountUnits: "1000",
      hederaTx: "0.0.100@1.2",
    };
    await records.receipt(r);
    await records.receipt(r);
    const rows = await db.select().from(marketReceipts);
    expect(rows).toMatchObject([{ kind: "lookup", hcsSeq: 1 }]);
    expect(t.messages).toEqual([{ v: 1, type: "receipt", kind: "lookup", ...r }]);
    const topic = await (await app.request("/market/records")).json();
    expect(topic).toEqual({
      topic: {
        topicId: "0.0.7777",
        hashscan: "https://hashscan.io/testnet/topic/0.0.7777",
        mirror: "https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.7777/messages",
      },
    });
  });
});
