import { booksMessage, signBooksLine } from "@app/records";
import { Hono } from "hono";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { booksReader } from "./reader";
import { booksRoutes, type booksView } from "./routes";

const scout = privateKeyToAccount(generatePrivateKey());
const JOB = `0x${"11".repeat(32)}` as const;
const base = { category: "hire" as const, job: JOB, at: 1_800_000_000, description: "d" };

async function topicWith(extra: object[] = []) {
  const lines = [
    {
      ...base,
      id: "rev-1111",
      kind: "revenue" as const,
      amountUnits: "20000",
      counterparty: { account: "0.0.777" },
      tx: "0xabc",
    },
    {
      ...base,
      id: "rev-2222",
      kind: "revenue" as const,
      amountUnits: "20000",
      counterparty: { account: "0.0.5" },
      job: `0x${"22".repeat(32)}` as const,
    },
    {
      ...base,
      id: "inf-1111",
      kind: "cost" as const,
      category: "inference" as const,
      amountUnits: "400",
    },
    {
      ...base,
      id: "dec-1111",
      kind: "decision" as const,
      category: "agent" as const,
      amountUnits: "0",
      description: "Hired X",
    },
  ];
  const msgs = [];
  for (const l of lines) {
    const { record, signature } = await signBooksLine(scout, l);
    msgs.push(booksMessage(record, signature));
  }
  msgs.push(...extra);
  return msgs.map((m, i) => ({
    sequence_number: i + 1,
    consensus_timestamp: `1800000000.00000000${i}`,
    message: Buffer.from(JSON.stringify(m)).toString("base64"),
  }));
}

const fakeMirror = (messages: object[]) =>
  (async () => Response.json({ messages, links: { next: null } })) as unknown as typeof fetch;

function app(messages: object[]) {
  const reader = booksReader({
    mirrorUrl: "https://m",
    topicId: "0.0.9",
    fetchImpl: fakeMirror(messages),
    ttlMs: 0,
  });
  const a = new Hono();
  a.route(
    "/",
    booksRoutes({
      reader,
      hashscanUrl: "https://hashscan.io/testnet",
      builderAccounts: new Set(["0.0.5"]),
    }),
  );
  return a;
}

describe("a line Hedera split into chunks", () => {
  it("is read as one message, in the first chunk's place", async () => {
    const msgs = (await topicWith()) as { message: string }[];
    const whole = Buffer.from(msgs[0]?.message ?? "", "base64");
    const cut = Math.floor(whole.length / 2);
    const txn = { account_id: "0.0.7", transaction_valid_start: "1800000000.1" };
    const chunk = (n: number, bytes: Buffer, seq: number) => ({
      sequence_number: seq,
      consensus_timestamp: `1800000000.00000010${n}`,
      message: bytes.toString("base64"),
      chunk_info: { initial_transaction_id: txn, number: n, total: 2 },
    });
    const split = [
      chunk(1, whole.subarray(0, cut), 1),
      chunk(2, whole.subarray(cut), 2),
      ...msgs.slice(1),
    ];
    const res = await app(split).request(`/market/agents/${scout.address}/books`);
    const b = (await res.json()) as ReturnType<typeof booksView>;
    expect(b.reconciliation).toMatchObject({ lines: 4, rejectedMessages: 0, ok: true });
  });
});

describe("GET /market/agents/:address/books", () => {
  it("reads signed lines from the topic, totals them, reconciles, and links every line", async () => {
    const forged = {
      v: 1,
      type: "books",
      record: { ...JSON.parse("{}"), agent: scout.address },
      sig: "0x00",
    };
    const res = await app(await topicWith([forged, "junk"] as object[])).request(
      `/market/agents/${scout.address}/books`,
    );
    expect(res.status).toBe(200);
    const b = (await res.json()) as ReturnType<typeof booksView>;
    expect(b.totals).toMatchObject({
      revenueUnits: "40000",
      costUnits: "400",
      marginUnits: "39600",
      outsideRevenueUnits: "20000",
    });
    expect(b.reconciliation).toMatchObject({
      lines: 4,
      decisions: 1,
      rejectedMessages: 2,
      ok: true,
    });
    expect(b.revenueByPayer.find((p) => p.account === "0.0.5")?.builder).toBe(true);
    expect(b.revenueByPayer.find((p) => p.account === "0.0.777")?.builder).toBe(false);
    const rev = b.lines.find((l) => l.id === "rev-1111");
    expect(rev?.payment?.hashscan).toBe("https://hashscan.io/testnet/transaction/0xabc");
    expect(rev?.hcs.hashscan).toMatch(/transaction\/1800000000\./);
  });

  it("a refunded sub-hire (a credit line) comes off the costs, and the books still reconcile", async () => {
    const E = `0x${"ee".repeat(32)}` as const;
    const extra = [];
    for (const l of [
      { id: "agent-1111", kind: "cost" as const, amountUnits: "2000" },
      { id: "credit-eeee", kind: "credit" as const, amountUnits: "2000" },
    ]) {
      const { record, signature } = await signBooksLine(scout, {
        ...base,
        category: "agent" as const,
        escrow: E,
        ...l,
      });
      extra.push(booksMessage(record, signature));
    }
    const res = await app(await topicWith(extra)).request(`/market/agents/${scout.address}/books`);
    const b = (await res.json()) as ReturnType<typeof booksView>;
    expect(b.totals).toMatchObject({ costUnits: "400", marginUnits: "39600" });
    expect(b.totals.costByCategory.agent).toBe("0");
    expect(b.reconciliation.ok).toBe(true);
    expect(b.subHires).toHaveLength(1);
    expect(b.subHires[0]).toMatchObject({
      escrow: E,
      amountUnits: "2000",
      steps: ["held", "refunded"],
      tone: "bad",
    });
    expect(b.lines.find((l) => l.id === "credit-eeee")).toMatchObject({
      kind: "credit",
      escrow: E,
    });
  });

  it("is 404 for an agent with no books, 400-ish for a bad address, 502 if Hedera can't be read", async () => {
    const a = app(await topicWith());
    expect(
      (await a.request(`/market/agents/${privateKeyToAccount(generatePrivateKey()).address}/books`))
        .status,
    ).toBe(404);
    expect((await a.request("/market/agents/nope/books")).status).toBe(404);
    const down = new Hono();
    down.route(
      "/",
      booksRoutes({
        reader: booksReader({
          mirrorUrl: "https://m",
          topicId: "0.0.9",
          fetchImpl: (async () => new Response("", { status: 500 })) as never,
        }),
        hashscanUrl: "h",
        builderAccounts: new Set(),
      }),
    );
    expect((await down.request(`/market/agents/${scout.address}/books`)).status).toBe(502);
  });

  it("groups a sub-hire's escrow steps: held, delivered, released, with a HashScan link for each", async () => {
    const E = `0x${"dd".repeat(32)}` as const;
    const extra = [];
    for (const l of [
      { id: "agent-dddd", kind: "cost" as const, tx: "0.0.1@1.2", at: 1_800_000_010 },
      { id: "dec-dddd-delivered", kind: "decision" as const, tx: "0.0.1@1.3" },
      { id: "dec-dddd-released", kind: "decision" as const, tx: "0.0.1@1.4" },
    ]) {
      const { record, signature } = await signBooksLine(scout, {
        ...base,
        category: "agent" as const,
        amountUnits: "2000",
        escrow: E,
        ...l,
      });
      extra.push(booksMessage(record, signature));
    }
    const res = await app(await topicWith(extra)).request(`/market/agents/${scout.address}/books`);
    const b = (await res.json()) as ReturnType<typeof booksView>;
    const hire = b.subHires.find((h) => h.escrow === E);
    expect(hire).toMatchObject({ steps: ["held", "delivered", "released"], tone: "done" });
    expect(hire?.proofs.map((p) => p.label)).toEqual([
      "Payment into escrow",
      "Delivered",
      "Released",
    ]);
    expect(hire?.proofs[0]?.url).toBe("https://hashscan.io/testnet/transaction/0.0.1@1.2");
  });
});

describe("how the agent buys", () => {
  it("reads procurement decisions and the pricing of each job from the signed lines", async () => {
    const extra = [];
    const lines = [
      {
        id: "proc-1111-aa",
        procurement: {
          skill: "uniswap-price",
          asked: [
            { name: "Uniswap Price", priceUnits: "2000", eligible: true },
            { name: "Uniswap TWAP", priceUnits: "1500", eligible: true },
          ],
          chosen: { name: "Uniswap TWAP", priceUnits: "1500" },
          savedUnits: "500",
        },
      },
      {
        id: "price-1111",
        pricing: { feeUnits: "16000", expectedCostUnits: "4000", marginUnits: "12000" },
      },
    ];
    for (const l of lines) {
      const { record, signature } = await signBooksLine(scout, {
        ...base,
        kind: "decision" as const,
        category: "agent" as const,
        amountUnits: "0",
        ...l,
      });
      extra.push(booksMessage(record, signature));
    }
    const res = await app(await topicWith(extra)).request(`/market/agents/${scout.address}/books`);
    const b = (await res.json()) as ReturnType<typeof booksView>;
    expect(b.buying).toMatchObject({ decisionCount: 1, savedUnits: "500" });
    expect(b.buying.decisions[0]).toMatchObject({
      skill: "uniswap-price",
      chosen: { name: "Uniswap TWAP", priceUnits: "1500" },
      savedUnits: "500",
    });
    expect(b.buying.decisions[0]?.hashscan).toMatch(/transaction\/1800000000\./);
    // job 1111's fee was booked as revenue (20000) with 400 of costs, so its real margin is known
    expect(b.buying.pricedJobs[0]).toMatchObject({
      feeUnits: "16000",
      expectedMarginUnits: "12000",
      actual: { revenueUnits: "20000", costUnits: "400", marginUnits: "19600" },
    });
    expect(b.reconciliation.ok).toBe(true);
  });

  it("is empty for an agent that never shopped", async () => {
    const res = await app(await topicWith()).request(`/market/agents/${scout.address}/books`);
    const b = (await res.json()) as ReturnType<typeof booksView>;
    expect(b.buying).toEqual({ decisions: [], decisionCount: 0, savedUnits: "0", pricedJobs: [] });
  });
});

describe("the books read is limited per visitor", () => {
  it("refuses a visitor who asks too often, and serves a repeat from memory", async () => {
    const reader = booksReader({
      mirrorUrl: "https://m",
      topicId: "0.0.9",
      fetchImpl: fakeMirror([]),
      ttlMs: 0,
    });
    const a = booksRoutes(
      { reader, hashscanUrl: "https://hashscan.io/testnet", builderAccounts: new Set() },
      { max: 2, windowMs: 60_000 },
    );
    const get = (addr: string) =>
      a.request(`/market/agents/${addr}/books`, { headers: { "x-forwarded-for": "9.9.9.9" } });
    const x = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
    expect((await get(x(1))).status).not.toBe(429);
    expect((await get(x(2))).status).not.toBe(429);
    expect((await get(x(3))).status).toBe(429);
  });
});
