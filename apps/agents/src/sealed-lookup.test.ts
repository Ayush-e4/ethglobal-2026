import { mandateDomain } from "@app/mandates";
import { sealedGet } from "@app/seal";
import { answerHash, payForAnswer } from "@app/x402";
import { Hono } from "hono";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agent, REGISTRY_ID, stubFacilitator } from "./a2a-rpc/test-kit";
import { type EscrowedLookup, EscrowedLookups } from "./jobs/lookup-escrow";
import { lookupRoutes } from "./jobs/lookup-routes";
import { sealedHttp } from "./sealed-http";
import { agentSealing } from "./sealing";

const sealing = agentSealing(generatePrivateKey(), agent.address);

describe("a lookup agent takes a sealed question and seals its answer", () => {
  let fac: Awaited<ReturnType<typeof stubFacilitator>>;
  beforeAll(async () => (fac = await stubFacilitator()));
  afterAll(() => void fac.server.close());
  const ESCROW_ID = `0x${"aa".repeat(32)}` as const;
  const ANSWER = {
    title: "1 LINK = 14 USDC",
    lines: [{ label: "Route", value: "LINK → USDC" }],
    source: "Uniswap v3",
  };

  function setup() {
    const seen: string[] = [];
    const jobs = new Map<string, EscrowedLookup>();
    const now = Math.floor(Date.now() / 1000);
    const lookups = new EscrowedLookups({
      registry: {
        getEscrow: async () => ({
          state: "held",
          payee: agent.address,
          amount: 1000n,
          startsAt: BigInt(now),
          deliverBy: BigInt(now + 600),
          reviewSeconds: 300,
        }),
        markDelivered: async () => ({ transactionHash: "0xdel" }),
      } as never,
      agent,
      jobs: {
        get: (k: string) => jobs.get(k),
        set: (k: string, v: EscrowedLookup) => void jobs.set(k, v),
        all: () => [...jobs],
      } as never,
      feeUnits: 1000n,
    });
    const app = new Hono();
    app.use("*", async (c, next) => {
      seen.push(c.req.url);
      await next();
    });
    sealedHttp(app, sealing);
    lookupRoutes(app, {
      feeUsd: "$0.001",
      accountId: "0.0.4242",
      facilitatorUrl: fac.url,
      form: {
        type: "object",
        properties: { base: { type: "string" }, quote: { type: "string" } },
        required: ["base"],
      },
      what: "Price a token.",
      answer: async (v) => (v.base === "LINK" ? ANSWER : null),
      escrow: { registryId: REGISTRY_ID, payee: agent.address, lookups },
    });
    return { app, jobs, seen };
  }
  const pay = (app: Hono, input: Record<string, unknown>, sealed?: ReturnType<typeof sealedGet>) =>
    payForAnswer({
      registry: {
        registry: "0x3287ee420479437d57fcace38368c3df98e32737",
        domain: () => mandateDomain(296, "0x3287ee420479437d57fcace38368c3df98e32737"),
        escrowIdOf: async () => ESCROW_ID,
      } as never,
      ids: {
        idOf: async () => REGISTRY_ID,
        evmAddress: async (id: string) =>
          id === REGISTRY_ID ? "0x3287ee420479437d57fcace38368c3df98e32737" : agent.address,
      } as never,
      concierge: privateKeyToAccount(generatePrivateKey()),
      mandateId: 7n,
      ownerAccount: "0.0.1",
      endpoint: "http://agent",
      input,
      expect: { maxAmount: 1000n, payee: agent.address },
      escrow: { minReviewSeconds: 120 },
      sealed,
      fetchImpl: ((u: string | URL | Request, i?: RequestInit) =>
        app.request(new Request(u, i))) as never,
    });

  it("the question never appears in a URL, the answer comes back sealed, and the delivery hash is salted", async () => {
    const { app, jobs, seen } = setup();
    const call = sealedGet({
      purpose: "answer",
      agent: agent.address,
      agentKey: sealing.publicKey,
      input: { base: "LINK", quote: "USDC" },
    });
    const r = await pay(app, { base: "LINK", quote: "USDC" }, call);
    expect(r.answer).toMatchObject({ title: "1 LINK = 14 USDC" });
    expect(seen.length).toBeGreaterThan(0);
    for (const u of seen) expect(u).not.toMatch(/LINK/);
    const job = [...jobs.values()][0] as EscrowedLookup;
    expect(r.answerHash).toBe(job.answerHash);
    expect(job.answerHash).not.toBe(answerHash(ANSWER)); // salted: a guess at the answer can't confirm it
  });

  it("a sealed question the agent has no answer for is refused in the clear, nothing charged", async () => {
    const { app } = setup();
    const call = sealedGet({
      purpose: "answer",
      agent: agent.address,
      agentKey: sealing.publicKey,
      input: { base: "ZZZ" },
    });
    await expect(pay(app, { base: "ZZZ" }, call)).rejects.toThrow(/Nothing found/);
  });

  it("an unsealed question still works, and its hash is the plain one", async () => {
    const { app } = setup();
    const r = await pay(app, { base: "LINK" });
    expect(r.answerHash).toBe(answerHash(ANSWER));
  });
});
