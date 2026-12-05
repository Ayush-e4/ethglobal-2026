import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAgent } from "../../../../packages/agent-kit/src/index";
import { fakeRegistry, hire, stubFacilitator } from "../../../../packages/agent-kit/src/testing";
import { SCOUT_FORM } from "../scout/config";
import { quillDef } from "./agent";
import { QUILL, quillEnv } from "./config";

let fac: Awaited<ReturnType<typeof stubFacilitator>>;
beforeAll(async () => {
  fac = await stubFacilitator();
});
afterAll(() => void fac.server.close());

const quoter = { block: async () => 1n, quote: async () => Promise.reject(new Error("no pool")) };
const usage = { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 };

function build(respond: () => Promise<{ text: string; usage: typeof usage }>) {
  const key = generatePrivateKey();
  const { registry, calls } = fakeRegistry({
    payee: privateKeyToAccount(key).address,
    amount: 25_000n,
  });
  const agent = createAgent(quillDef({ luna: { respond }, quoter }), {
    env: {
      ...quillEnv({ QUILL_PRIVATE_KEY: key, QUILL_ACCOUNT_ID: "0.0.1234" }),
      FACILITATOR_URL: fac.url,
      AGENT_DATA_DIR: mkdtempSync(`${tmpdir()}/quill-`),
      AGENT_URL: "https://quill.example.com",
    },
    deps: {
      registry: registry as never,
      market: { delivery: vi.fn(async () => ({})), listing: vi.fn(async () => ({})) } as never,
    },
  });
  return { agent, calls };
}

describe("Quill", () => {
  it("competes with Scout: same skill, same form, a lower and moving price", () => {
    const { agent } = build(async () => ({ text: "x", usage }));
    expect(agent.listing).toMatchObject({ skill: "research", name: "Quill", feeUnits: "25000" }); // the listed fee is its ceiling
    expect(agent.listing.form).toEqual(SCOUT_FORM);
    expect(agent.listing.description).toMatch(/0\.01 to 0\.025 test USDC/);
    expect(QUILL.pricing.strategy).toBe("load");
  });

  it("quotes an offer for Scout's own example topic", async () => {
    const { agent } = build(async () => ({ text: "x", usage }));
    const res = await agent.app.request("/quote?task=research&topic=ETH%20against%20BTC%20today");
    expect(res.status).toBe(200);
    const { offers } = (await res.json()) as { offers: { feeUnits: string; sig: string }[] };
    expect(offers[0]?.feeUnits).toBe("10000"); // idle: the lowest price
    expect(offers[0]?.sig).toMatch(/^0x/);
  });

  it("delivers a brief, and refunds the fee when the model fails", async () => {
    const ok = build(async () => ({ text: "A brief. What I did not check: news.", usage }));
    const paid = await hire(ok.agent.app, {
      payee: ok.agent.agent.address,
      query: { topic: "tulips" },
    });
    await ok.agent.worker.process(String(paid.body.escrowId) as `0x${string}`);
    expect(ok.calls.markDelivered).toHaveLength(1);

    const bad = build(async () => Promise.reject(new Error("HTTP 500")));
    const failed = await hire(bad.agent.app, {
      payee: bad.agent.agent.address,
      query: { topic: "tulips" },
    });
    await bad.agent.worker.process(String(failed.body.escrowId) as `0x${string}`);
    expect(bad.calls.refunds).toHaveLength(1);
    expect(bad.calls.markDelivered).toHaveLength(0);
  });
});
