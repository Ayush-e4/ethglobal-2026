import type { AddressInfo } from "node:net";
import { mandateDomain } from "@app/mandates";
import { answerHash, facilitatorApp, payForAnswer } from "@app/x402";
import { serve } from "@hono/node-server";
import { x402Facilitator } from "@x402/core/facilitator";
import { Hono } from "hono";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { JsonStore } from "../store";
import { type EscrowedLookup, EscrowedLookups, LOOKUP_QUOTE } from "./lookup-escrow";
import { lookupRoutes } from "./lookup-routes";

const REGISTRY = "0x3287ee420479437d57fcace38368c3df98e32737";
const REGISTRY_ID = "0.0.11329685";
const ESCROW_ID = `0x${"aa".repeat(32)}` as const;
const agent = privateKeyToAccount(generatePrivateKey());
const ANSWER = {
  title: "HDFC Bank",
  lines: [{ label: "IFSC", value: "HDFC0000240" }],
  source: "t",
};
const mem = () => {
  const m = new Map<string, EscrowedLookup>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: EscrowedLookup) => void m.set(k, v),
    all: () => [...m],
  } as unknown as JsonStore<EscrowedLookup>;
};
const escrowState = (over: object = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return {
    state: "held",
    payee: agent.address,
    amount: 1000n,
    startsAt: BigInt(now),
    deliverBy: BigInt(now + 600),
    reviewSeconds: 300,
    ...over,
  };
};
function lookups(state: () => object, market?: { delivery: ReturnType<typeof vi.fn> }) {
  const registry = {
    getEscrow: vi.fn(async () => state()),
    markDelivered: vi.fn(async () => ({ transactionHash: "0xdel" })),
    refund: vi.fn(async () => ({ transactionHash: "0xref" })),
  };
  const jobs = mem();
  return {
    registry,
    jobs,
    l: new EscrowedLookups({
      registry: registry as never,
      agent,
      jobs,
      feeUnits: 1000n,
      market: market as never,
      task: "uniswap-price",
    }),
  };
}

describe("a lookup agent's escrowed answers", () => {
  it("marks the escrow delivered with the answer's hash", async () => {
    const { l, registry, jobs } = lookups(() => escrowState());
    const r = await l.accept(ESCROW_ID, ANSWER);
    expect(r.ok).toBe(true);
    await l.deliver(ESCROW_ID);
    expect(registry.markDelivered).toHaveBeenCalledWith(agent, ESCROW_ID, answerHash(ANSWER));
    expect(jobs.get(ESCROW_ID)).toMatchObject({ status: "delivered", deliveredTx: "0xdel" });
  });

  it("files a signed delivery record with the answer's hash, and a failing market never blocks", async () => {
    const market = { delivery: vi.fn(async () => ({ ok: true })) };
    const { l, jobs } = lookups(() => escrowState(), market);
    await l.accept(ESCROW_ID, ANSWER);
    await l.deliver(ESCROW_ID);
    expect(market.delivery).toHaveBeenCalledWith({
      job: ESCROW_ID,
      task: "uniswap-price",
      quote: LOOKUP_QUOTE,
      status: "delivered",
      resultHash: answerHash(ANSWER),
    });
    const down = { delivery: vi.fn(async () => Promise.reject(new Error("market down"))) };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = lookups(() => escrowState(), down);
    await b.l.accept(ESCROW_ID, ANSWER);
    await b.l.deliver(ESCROW_ID);
    expect(b.jobs.get(ESCROW_ID)?.status).toBe("delivered");
    quiet.mockRestore();
    expect(jobs.get(ESCROW_ID)?.status).toBe("delivered");
  });

  it("files nothing when the buyer already settled it", async () => {
    const market = { delivery: vi.fn(async () => ({ ok: true })) };
    const { l } = lookups(() => escrowState({ state: "released" }), market);
    await l.accept(ESCROW_ID, ANSWER).catch(() => null);
    await l.deliver(ESCROW_ID);
    expect(market.delivery).not.toHaveBeenCalled();
  });

  it("refuses an escrow that isn't held for it, or holds less than its fee", async () => {
    for (const bad of [
      { payee: `0x${"11".repeat(20)}` },
      { amount: 999n },
      { state: "refunded" },
    ]) {
      const { l, jobs } = lookups(() => escrowState(bad));
      expect((await l.accept(ESCROW_ID, ANSWER)).ok).toBe(false);
      expect(jobs.get(ESCROW_ID)).toBeUndefined();
    }
  });

  it("refuses and refunds an escrow with terms other than the ones offered", async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const bad of [
      { startsAt: BigInt(now + 3600), deliverBy: BigInt(now + 4200) }, // undo, then cancel
      { deliverBy: BigInt(now + 1) },
      { reviewSeconds: 0 },
    ]) {
      const { l, registry, jobs } = lookups(() => escrowState(bad));
      const r = await l.accept(ESCROW_ID, ANSWER);
      expect(r.ok).toBe(false);
      expect(r).toHaveProperty("reason");
      expect(registry.refund).toHaveBeenCalledWith(agent, ESCROW_ID);
      expect(jobs.get(ESCROW_ID)).toBeUndefined();
    }
  });

  it("skips markDelivered (and its HBAR) when the buyer already settled it", async () => {
    let state = "held";
    const { l, registry, jobs } = lookups(() => escrowState({ state }));
    await l.accept(ESCROW_ID, ANSWER);
    state = "released";
    await l.deliver(ESCROW_ID);
    expect(registry.markDelivered).not.toHaveBeenCalled();
    expect(jobs.get(ESCROW_ID)?.status).toBe("released");
  });

  it("refunds only an escrow Hedera says is disputed, once", async () => {
    let state = "delivered";
    const { l, registry } = lookups(() => escrowState({ state }));
    await l.accept(ESCROW_ID, ANSWER).catch(() => null);
    expect((await l.onDispute(ESCROW_ID)).outcome).toBe("not_found");
    state = "held";
    await l.accept(ESCROW_ID, ANSWER);
    state = "delivered";
    expect((await l.onDispute(ESCROW_ID)).outcome).toBe("not_disputed");
    state = "disputed";
    expect(await l.onDispute(ESCROW_ID)).toEqual({ outcome: "refunded", refundTx: "0xref" });
    expect((await l.onDispute(ESCROW_ID)).outcome).toBe("refunded");
    expect(registry.refund).toHaveBeenCalledTimes(1);
  });
});

describe("GET /answer: two ways to pay", () => {
  let server: ReturnType<typeof serve>;
  let facilitator: string;
  const settled = vi.fn(async (_payload: unknown, _req: unknown) => ({
    success: true as const,
    transaction: "0.0.5@9.9",
    network: "hedera:testnet" as const,
    payer: "0.0.1",
  }));
  beforeAll(async () => {
    const f = new x402Facilitator().register("hedera:testnet", {
      scheme: "exact",
      caipFamily: "hedera:*",
      getExtra: () => ({ assetTransferMethods: ["transferExecutor"], executors: [REGISTRY_ID] }),
      getSigners: () => ["0.0.30"],
      verify: async () => ({ isValid: true, payer: "0.0.1" }),
      settle: settled,
    } as never);
    server = serve({ fetch: facilitatorApp(f).fetch, port: 0 });
    await new Promise((r) => server.once("listening", r));
    facilitator = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  function lookupApp(withEscrow: boolean) {
    const { l, jobs } = lookups(() => escrowState());
    const app = new Hono();
    lookupRoutes(app, {
      feeUsd: "$0.001",
      accountId: "0.0.4242",
      facilitatorUrl: facilitator,
      form: { type: "object", properties: { ifsc: { type: "string" } }, required: ["ifsc"] },
      what: "Look up an IFSC code.",
      answer: async () => ANSWER,
      escrow: withEscrow
        ? { registryId: REGISTRY_ID, payee: agent.address, lookups: l }
        : undefined,
    });
    return { app, l, jobs };
  }
  const ids = {
    idOf: async () => REGISTRY_ID,
    evmAddress: async (id: string) => (id === REGISTRY_ID ? REGISTRY : agent.address),
  };
  const buy = (app: Hono, escrow?: object) =>
    payForAnswer({
      registry: {
        registry: REGISTRY,
        domain: () => mandateDomain(296, REGISTRY),
        escrowIdOf: async () => ESCROW_ID,
      } as never,
      ids: ids as never,
      concierge: privateKeyToAccount(generatePrivateKey()),
      mandateId: 7n,
      ownerAccount: "0.0.1",
      endpoint: "http://agent",
      input: { ifsc: "HDFC0000240" },
      expect: { maxAmount: 1000n, payee: agent.address },
      escrow,
      fetchImpl: ((u: string | URL | Request, i?: RequestInit) =>
        app.request(new Request(u, i))) as never,
    });

  it("offers the direct payment first and escrow second; escrow is held and delivered", async () => {
    const { app, jobs } = lookupApp(true);
    const unpaid = await app.request("/answer?ifsc=HDFC0000240");
    expect(unpaid.status).toBe(402);
    console.log(
      JSON.stringify(JSON.parse(atob(unpaid.headers.get("PAYMENT-REQUIRED") ?? "e30=")), null, 1),
    );
    const r = await buy(app, { minReviewSeconds: 120 });
    expect(r.answerHash).toBe(answerHash(ANSWER));
    // the escrow id comes from the signed terms in the payment header, not from us
    expect(jobs.all().map(([, j]) => j)).toMatchObject([
      { status: "held", answerHash: answerHash(ANSWER) },
    ]);
    expect(settled.mock.calls.at(-1)?.[1]).toMatchObject({
      payTo: REGISTRY_ID,
      extra: { escrow: { payee: agent.address, undoSeconds: 0, reviewSeconds: 300 } },
    });
  });

  it("a buyer that doesn't ask for escrow still pays the agent directly", async () => {
    const { app, jobs } = lookupApp(true);
    const r = await buy(app);
    expect(r.payTx).toBe("0.0.5@9.9");
    expect(jobs.all()).toHaveLength(0);
  });

  it("an agent with no registry configured offers only the direct payment", async () => {
    const { app } = lookupApp(false);
    await expect(buy(app, {})).rejects.toThrow(/escrow/);
  });
});
