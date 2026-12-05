import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAgent } from "./agent";
import { type Pricing, priceOf, pricingNote } from "./pricing";
import { fakeRegistry, hire, stubFacilitator } from "./testing";
import type { AgentDef } from "./types";

const idle = { queue: 0, jobsLastHour: 0, input: {} };
const range = { min: "$0.01", max: "$0.025" };

describe("priceOf", () => {
  it("load: min when idle, max when the queue is full, in between on the way", () => {
    const p: Pricing = { ...range, strategy: "load", fullAt: 4 };
    expect(priceOf(p, idle)).toBe(10_000n);
    expect(priceOf(p, { ...idle, queue: 2 })).toBe(17_500n);
    expect(priceOf(p, { ...idle, queue: 4 })).toBe(25_000n);
    expect(priceOf(p, { ...idle, queue: 40 })).toBe(25_000n); // never above max
  });

  it("demand: follows the jobs of the last hour, not the queue", () => {
    const p: Pricing = { ...range, strategy: "demand", fullAt: 10 };
    expect(priceOf(p, { ...idle, queue: 9 })).toBe(10_000n);
    expect(priceOf(p, { ...idle, jobsLastHour: 10 })).toBe(25_000n);
  });

  it("a custom function sets the price, but stays inside the range", () => {
    const by = (out: string | number): Pricing => ({ ...range, strategy: () => out });
    expect(priceOf(by("$0.0151"), idle)).toBe(15_100n);
    expect(priceOf(by(0.5), idle)).toBe(25_000n);
    expect(priceOf(by(0), idle)).toBe(10_000n);
    expect(priceOf(by(Number.NaN), idle)).toBe(10_000n);
  });

  it("sees the input, so a price can depend on the request", () => {
    const p: Pricing = {
      ...range,
      strategy: ({ input }) => (String(input.word).length > 5 ? "$0.02" : "$0.01"),
    };
    expect(priceOf(p, { ...idle, input: { word: "hi" } })).toBe(10_000n);
    expect(priceOf(p, { ...idle, input: { word: "longer word" } })).toBe(20_000n);
  });

  it("refuses a bad range, and describes a good one", () => {
    expect(() => priceOf({ min: "$0.03", max: "$0.01", strategy: "load" }, idle)).toThrow(/min/);
    expect(pricingNote({ ...range, strategy: "load" })).toMatch(/0\.01 to 0\.025 test USDC.*queue/);
  });
});

describe("a priced agent", () => {
  let fac: Awaited<ReturnType<typeof stubFacilitator>>;
  beforeAll(async () => {
    fac = await stubFacilitator();
  });
  afterAll(() => void fac.server.close());

  const def: AgentDef = {
    name: "Echo",
    skill: "echo",
    title: "Echo a word",
    description: "Says it back.",
    service: { model: "Echo", promise: "Whatever you send, back." },
    feeUsd: "$0.025",
    pricing: { ...range, strategy: "load", fullAt: 2 },
    form: {
      type: "object",
      properties: { word: { type: "string", maxLength: 40, examples: ["hello"] } },
      required: ["word"],
    },
    run: async (input) => `you said ${input.word}`,
  };

  function build(amount: bigint) {
    const key = generatePrivateKey();
    const { registry } = fakeRegistry({ payee: privateKeyToAccount(key).address, amount });
    const agent = createAgent(def, {
      env: {
        AGENT_PRIVATE_KEY: key,
        AGENT_ACCOUNT_ID: "0.0.1234",
        FACILITATOR_URL: fac.url,
        AGENT_DATA_DIR: mkdtempSync(`${tmpdir()}/kit-`),
        AGENT_URL: "https://echo.example.com/",
      },
      deps: {
        registry: registry as never,
        market: { delivery: vi.fn(async () => ({})), listing: vi.fn(async () => ({})) } as never,
      },
    });
    return agent;
  }
  const offer = async (a: ReturnType<typeof build>) =>
    (
      (await (await a.app.request("/quote?task=t&word=hi")).json()) as {
        offers: { key: string; feeUnits: string }[];
      }
    ).offers[0] as { key: string; feeUnits: string };

  it("advertises its range, and quotes the price of the moment", async () => {
    const a = build(25_000n);
    expect(a.listing.feeUnits).toBe("25000"); // the ceiling: a quote is never above it
    expect(a.listing.description).toMatch(/0\.01 to 0\.025 test USDC/);
    expect(a.listing.sealKey).toBeTruthy();
    expect((await offer(a)).feeUnits).toBe("10000");
  });

  it("asks exactly the quoted fee in escrow, and the price rises as jobs queue up", async () => {
    const a = build(25_000n);
    const first = await offer(a);
    const unpaid = await a.app.request("/book", {
      method: "POST",
      headers: { "content-type": "application/json", "x-quote": first.key },
      body: JSON.stringify({
        quote: first.key,
        guest: { firstName: "A", lastName: "B", email: "a@b.co", phone: "12345" },
      }),
    });
    const terms = JSON.parse(atob(unpaid.headers.get("PAYMENT-REQUIRED") ?? "e30="));
    expect(terms.accepts[0].amount).toBe("10000");

    // Two paid jobs waiting: the queue is at fullAt, so the next quote is the max.
    for (let i = 0; i < 2; i++)
      expect((await hire(a.app, { payee: a.agent.address, query: { word: `w${i}` } })).status).toBe(
        202,
      );
    expect((await offer(a)).feeUnits).toBe("25000");
  });

  it("does not take a payment below the quoted fee", async () => {
    const a = build(1_000n); // the escrow holds less than the quote asks
    const booked = await hire(a.app, { payee: a.agent.address, query: { word: "hi" } });
    expect(booked.status).toBe(402);
  });
});
