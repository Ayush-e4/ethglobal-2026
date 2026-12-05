import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAgent } from "./agent";
import { loadAgentEnv, PUBLIC_REGISTRY } from "./config";
import { fakeRegistry, hire, stubFacilitator } from "./testing";
import type { AgentDef } from "./types";

const def: AgentDef = {
  name: "Echo",
  skill: "echo",
  title: "Echo a word",
  description: "Says it back.",
  service: { model: "Echo", promise: "Whatever you send, back." },
  feeUsd: "$0.01",
  form: {
    type: "object",
    properties: { word: { type: "string", maxLength: 40, examples: ["hello"] } },
    required: ["word"],
  },
  run: async (input) => `you said ${input.word}`,
};

let fac: Awaited<ReturnType<typeof stubFacilitator>>;
beforeAll(async () => {
  fac = await stubFacilitator();
});
afterAll(() => void fac.server.close());

function build(d: AgentDef = def, registryOver: { reviewSeconds?: number } = {}) {
  const key = generatePrivateKey();
  const { registry, calls } = fakeRegistry({
    payee: privateKeyToAccount(key).address,
    amount: 10_000n,
    ...registryOver,
  });
  const market = { delivery: vi.fn(async () => ({})), listing: vi.fn(async () => ({})) };
  const agent = createAgent(d, {
    env: {
      AGENT_PRIVATE_KEY: key,
      AGENT_ACCOUNT_ID: "0.0.1234",
      FACILITATOR_URL: fac.url,
      AGENT_DATA_DIR: mkdtempSync(`${tmpdir()}/kit-`),
      AGENT_URL: "https://echo.example.com/",
    },
    deps: { registry: registry as never, market: market as never },
  });
  return { agent, calls, market };
}

describe("loadAgentEnv", () => {
  const ok = { AGENT_PRIVATE_KEY: `0x${"11".repeat(32)}`, AGENT_ACCOUNT_ID: "0.0.5" };
  it("defaults to the public escrow, and treats empty values as unset", () => {
    const c = loadAgentEnv({ ...ok, AGENT_URL: "", MARKET_URL: "" }, "/work");
    expect(c).toMatchObject({
      registryId: PUBLIC_REGISTRY.id,
      port: 8810,
      publicUrl: "http://localhost:8810",
      dataDir: "/work/.data",
      erc8004: true,
    });
  });
  it("names the missing setting and the command that fixes it, never a value", () => {
    expect(() => loadAgentEnv({})).toThrow(/setup-agent/);
    expect(() => loadAgentEnv({ ...ok, AGENT_PRIVATE_KEY: "secret" })).not.toThrow(/secret/);
  });
});

describe("createAgent", () => {
  it("lists with its form, fee and public address, signed by the market client", async () => {
    const { agent } = build();
    expect(agent.listing).toMatchObject({
      name: "Echo",
      endpoint: "https://echo.example.com",
      hederaAccount: "0.0.1234",
      feeUnits: "10000",
    });
    expect(agent.listing).not.toHaveProperty("guest"); // nobody's details are asked for
  });

  it("asks for the fee over x402 into the escrow, with the windows the review wants", async () => {
    const { agent } = build();
    const res = await agent.app.request("/book", {
      method: "POST",
      headers: { "content-type": "application/json", "x-quote": "0x" },
      body: "{}",
    });
    expect(res.status).toBe(400); // no quote: nothing to pay for
    const q = (await (await agent.app.request("/quote?task=t&word=hi")).json()) as {
      offers: { key: string }[];
    };
    const key = q.offers[0]?.key as string;
    const unpaid = await agent.app.request("/book", {
      method: "POST",
      headers: { "content-type": "application/json", "x-quote": key },
      body: JSON.stringify({
        quote: key,
        guest: { firstName: "A", lastName: "B", email: "a@b.co", phone: "12345" },
      }),
    });
    expect(unpaid.status).toBe(402);
    const terms = JSON.parse(atob(unpaid.headers.get("PAYMENT-REQUIRED") ?? "e30="));
    const accept = terms.accepts[0];
    expect(accept).toMatchObject({ payTo: PUBLIC_REGISTRY.id, amount: "10000" });
    expect(accept.extra.escrow).toMatchObject({
      payee: agent.agent.address,
      undoSeconds: 60,
      reviewSeconds: 600,
    });
  });

  it("refunds a payment whose escrow has a shorter review than it offered", async () => {
    const { agent, calls } = build(def, { reviewSeconds: 5 });
    const booked = await hire(agent.app, { payee: agent.agent.address, query: { word: "hi" } });
    expect(booked.status).toBe(402);
    expect(booked.body).toMatchObject({ error: "payment_not_held", refunded: true });
    expect(calls.refunds).toHaveLength(1);
  });

  it("refunds a job whose work takes too long", async () => {
    const { agent, calls } = build({
      ...def,
      runTimeoutSeconds: 0.05,
      run: () => new Promise(() => {}),
    });
    const booked = await hire(agent.app, { payee: agent.agent.address, query: { word: "hi" } });
    await agent.worker.process(String(booked.body.escrowId) as `0x${string}`);
    expect(calls.refunds).toHaveLength(1);
    const job = (await (await agent.app.request(`/jobs/${booked.body.escrowId}`)).json()) as {
      note: string;
    };
    expect(job.note).toMatch(/took longer than/);
  });

  it("delivers the result and commits to its sha256 on Hedera", async () => {
    const { agent, calls } = build();
    const booked = await hire(agent.app, { payee: agent.agent.address, query: { word: "hi" } });
    const escrow = String(booked.body.escrowId) as `0x${string}`;
    await agent.worker.process(escrow);
    const job = (await (await agent.app.request(`/jobs/${escrow}`)).json()) as {
      result: string;
      bookingId: string;
    };
    expect(job.result).toBe("you said hi");
    expect(job.bookingId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(calls.markDelivered).toHaveLength(1);
  });
});
