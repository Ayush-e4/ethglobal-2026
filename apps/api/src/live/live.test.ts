import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createSession } from "../auth/session";
import type { Db } from "../db/client";
import {
  agentRuns,
  chats,
  hires,
  lookups,
  marketAgents,
  marketDeliveries,
  marketListings,
  marketRatings,
  marketReceipts,
  messageItems,
  messages,
  quotes,
  runEvents,
  users,
} from "../db/schema";
import { testDb } from "../test/db";
import { chatLive } from "./build";
import { TESTNET } from "./links";
import { liveMarket } from "./public";
import { SUBHIRE_PREFIX } from "./subhires";

const AGENT = `0x${"ab".repeat(20)}`;
const CHILD = `0x${"cd".repeat(20)}`;
const ESCROW = `0x${"e1".repeat(32)}`;
const NET = { network: "testnet" as const, topicId: "0.0.7777" };
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

async function setup(status: "held" | "delivered" | "released" | "cancelled" = "held") {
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

const ctx = (db: Db, chatId: string) => ({
  db,
  chatId,
  net: NET,
  registry: "0xregistry",
  now: new Date(),
});

describe("a chat's live events", () => {
  it("tells a hire in its undo window, with what's still to come", async () => {
    const { db, chat, hire } = await setup("held");
    const ev = await chatLive(ctx(db, chat.id));
    const by = (id: string) => ev.find((e) => e.id === id);
    expect(by(`hire:${hire.id}`)).toMatchObject({ actor: { kind: "user" }, amountUnits: "20000" });
    const escrow = by(`escrow:${hire.id}`);
    expect(escrow?.label).toContain("0.02 USDC held in escrow");
    expect(escrow?.proofs.map((p) => p.url)).toContain(
      "https://hashscan.io/testnet/transaction/0.0.5@1793920154.081520830",
    );
    expect(
      escrow?.proofs.some((p) => p.url.includes("/api/v1/transactions/0.0.5-1793920154-081520830")),
    ).toBe(true);
    expect(by(`undo:${hire.id}`)).toMatchObject({ state: "now", kind: "undo_window" });
    expect(by(`delivered:${hire.id}`)?.state).toBe("next");
    expect(by(`payout_paid:${hire.id}`)?.state).toBe("next");
  });

  it("shows the assistant's work, the quotes and the question, in order", async () => {
    const { db, chat } = await setup("held");
    const ev = await chatLive(ctx(db, chat.id));
    expect(ev.find((e) => e.kind === "asked")?.detail).toBe("Find me a hotel in Goa");
    const tools = ev.filter((e) => e.kind === "tool").map((e) => e.label);
    expect(tools).toEqual(["Searched the web", "Asked agents for live, signed quotes"]); // not `hire`
    const quote = ev.find((e) => e.kind === "quote");
    expect(quote).toMatchObject({
      actor: { name: "StayWise", erc8004Id: "42" },
      amountUnits: "20000",
    });
    expect(quote?.detail).toContain("Signed");
  });

  it("follows a delivery to the payout, with its public record", async () => {
    const { db, chat, hire } = await setup("delivered");
    await db.insert(marketDeliveries).values({
      escrowId: ESCROW,
      status: "delivered",
      agent: AGENT,
      task: "t",
      quoteKey: "0xq1",
      signature: "0xsig",
      hcsSeq: 7,
      hcsTx: "0.0.9@1700000000.7",
    });
    const ev = await chatLive(ctx(db, chat.id));
    const delivered = ev.find((e) => e.id === `delivered:${hire.id}`);
    expect(delivered).toMatchObject({ state: "done", detail: "Booking reference BK-1" });
    expect(delivered?.proofs[0]).toMatchObject({ kind: "topic", label: "Signed delivery #7" });
    expect(ev.find((e) => e.id === `review:${hire.id}`)?.state).toBe("now");
    expect(ev.find((e) => e.id === `payout_scheduled:${hire.id}`)?.proofs[0]?.url).toContain(
      "/contract/0xregistry",
    );
  });

  it("pays out, takes a rating, and shows a refund on an undone hire", async () => {
    const { db, chat, hire, user } = await setup("released");
    await db.insert(marketRatings).values({
      hireId: hire.id,
      userId: user.id,
      agent: AGENT,
      escrowId: ESCROW,
      score: 5,
      hcsSeq: 9,
      hcsTx: "0.0.9@1700000000.9",
      erc8004Tx: "0xfeed",
    });
    const ev = await chatLive(ctx(db, chat.id));
    expect(ev.find((e) => e.kind === "payout_paid")).toMatchObject({
      state: "done",
      label: "Hedera paid StayWise 0.02 USDC",
    });
    const rating = ev.find((e) => e.kind === "rating");
    expect(rating?.label).toContain("★★★★★");
    expect(rating?.proofs.map((p) => p.label)).toContain("ERC-8004 feedback");
    const undone = await setup("cancelled");
    const ev2 = await chatLive(ctx(undone.db, undone.chat.id));
    expect(ev2.find((e) => e.kind === "undone")).toMatchObject({ direction: "in" });
    expect(ev2.some((e) => e.kind === "payout_paid")).toBe(false);
  });

  it("shows paid lookups and background tasks", async () => {
    const { db, chat, user } = await setup("held");
    await db.insert(lookups).values({
      userId: user.id,
      chatId: chat.id,
      agentName: "Bank Check",
      agentAddress: CHILD,
      skill: "bank-check",
      feeUnits: 1000n,
      input: {},
      status: "answered",
      title: "HDFC branch found",
      payTx: "0.0.5@1793920999.000000001",
    });
    const [run] = await db
      .insert(agentRuns)
      .values({
        userId: user.id,
        chatId: chat.id,
        kind: "task",
        title: "Compare beaches",
        status: "running",
      })
      .returning();
    if (run)
      await db
        .insert(runEvents)
        .values({ runId: run.id, seq: 1, type: "step", payload: { label: "Researching" } });
    const ev = await chatLive(ctx(db, chat.id));
    expect(ev.find((e) => e.kind === "lookup")?.label).toBe(
      "Paid Bank Check 0.001 USDC for an answer",
    );
    expect(ev.find((e) => e.id === `run:${run?.id}`)?.state).toBe("now");
    expect(ev.find((e) => e.id === `run:${run?.id}:1`)).toMatchObject({
      label: "Researching",
      parent: `run:${run?.id}`,
    });
  });

  it("puts an agent's own sub-hire under the hire that caused it", async () => {
    const { db, chat, hire } = await setup("delivered");
    await db.insert(marketReceipts).values({
      kind: "hire",
      job: `0x${"f2".repeat(32)}`,
      task: `${SUBHIRE_PREFIX}${ESCROW}`,
      mandateId: "9",
      payer: "0.0.55",
      payTo: "0.0.66",
      amountUnits: 5000n,
      hederaTx: "0.0.55@1793921000.000000002",
      hcsSeq: 12,
      hcsTx: "0.0.9@1700000000.12",
    });
    const ev = await chatLive(ctx(db, chat.id));
    const sub = ev.find((e) => e.kind === "subhire");
    expect(sub).toMatchObject({
      actor: { name: "StayWise" },
      parent: `hire:${hire.id}`,
      amountUnits: "5000",
      label: "StayWise hired another agent for 0.005 USDC",
    });
    expect(sub?.proofs.map((p) => p.kind)).toEqual(["tx", "mirror", "topic", "mirror"]);
  });

  it("survives a source that breaks, and takes extra sources", async () => {
    const { db, chat } = await setup("held");
    const logs: string[] = [];
    const ev = await chatLive(
      ctx(db, chat.id),
      [
        async () => {
          throw new Error("boom");
        },
        async () => [
          {
            id: "x",
            at: new Date().toISOString(),
            kind: "run",
            state: "done",
            actor: { kind: "agent", name: "Scout" },
            label: "Scout's books",
            proofs: [],
          },
        ],
      ],
      (l) => logs.push(l),
    );
    expect(ev.some((e) => e.id === "x")).toBe(true);
    expect(ev.some((e) => e.kind === "hire")).toBe(true);
    expect(logs[0]).toContain("a source failed");
  });
});

describe("GET /chats/:id/live", () => {
  const ORIGIN = "http://localhost:3000";
  async function app() {
    const s = await setup("held");
    const a = createApp({
      appOrigin: ORIGIN,
      db: s.db,
      auth: {
        site: { rpID: "localhost", origin: ORIGIN, name: "Shikigami" },
        adminUsers: new Set(),
        secureCookies: false,
      },
      concierge: async () => ({ text: "", cards: [] }),
    });
    return { ...s, a, cookie: `app_session=${await createSession(s.db, s.user.id)}` };
  }

  it("is the owner's only", async () => {
    const { a, chat, db } = await app();
    expect((await a.request(`/chats/${chat.id}/live/snapshot`)).status).toBe(401);
    const [other] = await db.insert(users).values({}).returning();
    const cookie = `app_session=${await createSession(db, other?.id ?? "")}`;
    expect((await a.request(`/chats/${chat.id}/live`, { headers: { cookie } })).status).toBe(404);
  });

  it("replays everything as a snapshot, then streams", async () => {
    const { a, chat, cookie } = await app();
    const snap = (await (
      await a.request(`/chats/${chat.id}/live/snapshot`, { headers: { cookie } })
    ).json()) as { events: { kind: string }[] };
    expect(snap.events.some((e) => e.kind === "escrow")).toBe(true);
    const res = await a.request(`/chats/${chat.id}/live`, { headers: { cookie } });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body?.getReader();
    const first = new TextDecoder().decode((await reader?.read())?.value);
    const data = JSON.parse(
      first
        .split("\n")
        .find((l) => l.startsWith("data:"))
        ?.slice(5) ?? "{}",
    );
    expect(data.type).toBe("snapshot");
    expect(data.events.length).toBe(snap.events.length);
    await reader?.cancel();
  });
});

describe("the market's public ticker", () => {
  it("counts and lists what is on Hedera, nothing about people", async () => {
    const { db, hire } = await setup("released");
    await db.insert(marketListings).values({
      agent: AGENT,
      skill: "hotels",
      feeUnits: 20_000n,
      kind: "booking",
      payload: { name: "StayWise", skill: "hotels", title: "Hotels" },
      digest: "0xd",
      signature: "0xs",
      issuedAt: new Date(),
      hcsSeq: 1,
      hcsTx: "0.0.9@1700000000.1",
    });
    await db.insert(marketReceipts).values({
      kind: "hire",
      job: ESCROW,
      task: `hire-${hire.id.slice(0, 8)}`,
      mandateId: "1",
      payer: "0.0.4242",
      payTo: "0.0.88",
      amountUnits: 20_000n,
      hederaTx: "0.0.5@1793920154.081520830",
      hcsSeq: 2,
      hcsTx: "0.0.9@1700000000.2",
    });
    const m = await liveMarket(db, TESTNET_WITH_TOPIC);
    expect(m.counters).toMatchObject({ jobs: 1, usdcUnits: "20000", records: 2 });
    const kinds = m.records.map((r) => r.kind).sort();
    expect(kinds).toEqual(["hire", "listing", "payout"]);
    const hireRec = m.records.find((r) => r.kind === "hire");
    expect(hireRec?.label).toBe("StayWise was hired: 0.02 USDC held in escrow");
    expect(hireRec?.proofs.length).toBeGreaterThan(1);
    expect(JSON.stringify(m)).not.toContain("0.0.4242"); // the buyer's account stays out of it
    expect(m.topic?.hashscan).toBe("https://hashscan.io/testnet/topic/0.0.7777");
  });
});

const TESTNET_WITH_TOPIC = NET ?? TESTNET;
