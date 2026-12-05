import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createSession } from "../auth/session";
import { hires, marketListings, marketReceipts, users } from "../db/schema";
import { AGENT, ESCROW, NET, setup } from "./fixture";
import { counters, liveMarket } from "./public";
import { SUBHIRE_PREFIX } from "./subhires";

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
    // what the job was for (the hire's title, the quote's summary) never reaches the public ticker
    expect(JSON.stringify(m)).not.toMatch(/Park Inn|2 nights/);
    expect(m.topic?.hashscan).toBe("https://hashscan.io/testnet/topic/0.0.7777");
  });
});

describe("the market heartbeat counters", () => {
  it("sums only the USDC still in escrow, and counts sub-hires and payouts", async () => {
    const { db, chat, user } = await setup("held"); // held: 0.02 USDC in escrow
    const more = (status: "delivered" | "disputed" | "released" | "refunded", fee: bigint) => ({
      chatId: chat.id,
      userId: user.id,
      quoteKey: "0xq1",
      agentName: "StayWise",
      title: "t",
      feeUnits: fee,
      status,
    });
    await db.insert(hires).values([
      { ...more("delivered", 10_000n), priceUnits: 5_000n }, // fee and the trip price: 0.015
      more("disputed", 1_000n), // frozen, still held
      more("released", 99_000n), // paid out: not in escrow
      more("refunded", 77_000n), // went back: not in escrow
    ]);
    await db.insert(marketReceipts).values({
      kind: "hire",
      job: ESCROW,
      task: `${SUBHIRE_PREFIX}${ESCROW}`,
      mandateId: "1",
      payer: "0.0.55",
      payTo: "0.0.88",
      amountUnits: 2_000n,
      hederaTx: "0.0.55@1793921000.000000002",
    });
    const c = await counters(db, 2); // two more from agents' books
    expect(c.escrowUnits).toBe("36000"); // 20000 + 15000 + 1000
    expect(c.payouts).toBe(1);
    expect(c.subhires).toBe(3);
    expect((await liveMarket(db, NET)).counters.escrowUnits).toBe("36000");
  });

  it("is zero when nothing is held", async () => {
    const { db } = await setup("released");
    expect((await counters(db)).escrowUnits).toBe("0");
  });
});

const TESTNET_WITH_TOPIC = NET;
