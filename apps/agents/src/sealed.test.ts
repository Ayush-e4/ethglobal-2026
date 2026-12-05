import { generateKeypair, openResult, SealError, sealedBook, sealedGet } from "@app/seal";
import { generatePrivateKey } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agent, bookingAgent, QUOTE, signTerms, stubFacilitator } from "./a2a-rpc/test-kit";
import type { PaidJob } from "./jobs/types";
import { JobWorker } from "./jobs/worker";
import { agentSealing } from "./sealing";

const KEY = generatePrivateKey();
const sealing = agentSealing(KEY, agent.address);
const GUEST = {
  firstName: "Asha",
  lastName: "Rao",
  email: "asha@example.com",
  phone: "+919800000000",
};
const SECRET_TOPIC = "private-topic-about-the-merger";

describe("an agent's sealing key", () => {
  it("is the same after a restart (derived from its own key), and differs between agents", () => {
    expect(agentSealing(KEY, agent.address).publicKey).toBe(sealing.publicKey);
    expect(agentSealing(generatePrivateKey(), agent.address).publicKey).not.toBe(sealing.publicKey);
    expect(sealing.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(sealing.commit("x", { a: 1 })).not.toBe(sealing.commit("x", { a: 2 }));
  });
});

describe("a booking agent takes sealed quotes and bookings", () => {
  let fac: Awaited<ReturnType<typeof stubFacilitator>>;
  beforeAll(async () => (fac = await stubFacilitator()));
  afterAll(() => void fac.server.close());

  it("quotes a sealed request, sealing the offers to the buyer's key and to that request", async () => {
    const { app } = bookingAgent(fac.url, undefined, {}, sealing);
    const call = sealedGet({
      purpose: "quote",
      agent: agent.address,
      agentKey: sealing.publicKey,
      task: "t1",
      input: { topic: SECRET_TOPIC },
    });
    const res = await app.request(`/quote?task=t1&sealed=${call.param}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("A short brief");
    expect(call.open<{ offers: { key: string }[] }>(body).offers[0]?.key).toBe(QUOTE);
    // the same envelope, asked as another task: the agent refuses it
    expect((await app.request(`/quote?task=t2&sealed=${call.param}`)).status).toBe(400);
    // the plain path still works
    expect((await app.request(`/quote?topic=${SECRET_TOPIC}`)).status).toBe(200);
  });

  it("refuses garbage, an envelope for another agent, and sealed input when it has no key", async () => {
    const { app } = bookingAgent(fac.url, undefined, {}, sealing);
    expect((await app.request("/quote?task=t1&sealed=nonsense")).status).toBe(400);
    const other = sealedGet({
      purpose: "quote",
      agent: agent.address,
      agentKey: agentSealing(generatePrivateKey(), agent.address).publicKey,
      task: "t1",
      input: { topic: "x" },
    });
    expect((await app.request(`/quote?task=t1&sealed=${other.param}`)).status).toBe(400);
    const none = bookingAgent(fac.url).app;
    expect((await none.request(`/quote?task=t1&sealed=${other.param}`)).status).toBe(400);
  });

  it("takes the guest and reply key sealed, and seals the read token and the result to that key", async () => {
    const { app, jobs } = bookingAgent(fac.url, undefined, {}, sealing);
    await app.request("/quote?topic=x"); // the agent remembers the quote it offered
    const replyKey = generateKeypair();
    const sealed = sealedBook({
      agent: agent.address,
      agentKey: sealing.publicKey,
      quote: QUOTE,
      guest: GUEST,
      replyKey,
    });
    const body = JSON.stringify({ quote: QUOTE, sealed });
    const headers = { "content-type": "application/json", "x-quote": QUOTE };
    const unpaid = await app.request("/book", { method: "POST", headers, body });
    expect(unpaid.status).toBe(402);
    const terms = JSON.parse(
      Buffer.from(unpaid.headers.get("PAYMENT-REQUIRED") ?? "", "base64").toString(),
    );
    const payload = await signTerms(terms);
    const sig = Buffer.from(JSON.stringify(payload)).toString("base64");
    const paid = await app.request("/book", {
      method: "POST",
      headers: { ...headers, "PAYMENT-SIGNATURE": sig },
      body,
    });
    expect(paid.status).toBe(202);
    const job = jobs.all()[0]?.[1] as unknown as PaidJob;
    expect(job.guest).toEqual(GUEST); // the agent has it: it is who the booking is for
    expect(job.replyTo).toBe(Buffer.from(replyKey.publicKey).toString("base64url"));
    // the job's public page never shows the key or the guest
    const page = await (await app.request(`/jobs/${job.escrowId}`)).json();
    expect(JSON.stringify(page)).not.toContain("asha@example.com");
    expect(JSON.stringify(page)).not.toContain(job.replyTo as string);
    // a body that seals the guest for another quote is refused
    const wrong = JSON.stringify({
      quote: QUOTE,
      sealed: sealedBook({
        agent: agent.address,
        agentKey: sealing.publicKey,
        quote: `0x${"cd".repeat(32)}`,
        guest: GUEST,
        replyKey,
      }),
    });
    expect((await app.request("/book", { method: "POST", headers, body: wrong })).status).toBe(400);
  });
});

describe("a finished job is sealed to the buyer's key", () => {
  const ESCROW = `0x${"ef".repeat(32)}` as const;
  it("keeps the brief out of the job's page, and only the buyer's key opens it", async () => {
    const replyKey = generateKeypair();
    const jobs = new Map<string, PaidJob>();
    const store = {
      get: (k: string) => jobs.get(k),
      set: (k: string, v: PaidJob) => void jobs.set(k, v),
      all: () => [...jobs],
    };
    const quotes = { get: () => ({ key: QUOTE, task: "t", expiresAtMs: Date.now() + 1e5 }) };
    const worker = new JobWorker({
      registry: {
        getEscrow: async () => ({ state: "held" }),
        markDelivered: async () => ({ transactionHash: "0xdel" }),
      } as never,
      agent,
      supplier: {
        book: async () => ({
          bookingId: "brief:0x1",
          reference: "brief-1",
          result: "The private brief.",
        }),
        cancel: async () => {},
      },
      market: { delivery: vi.fn(async () => ({})) } as never,
      jobs: store as never,
      quotes: quotes as never,
    });
    jobs.set(ESCROW, {
      escrowId: ESCROW,
      quoteKey: QUOTE,
      task: "t",
      guest: GUEST,
      status: "held",
      startsAt: 0,
      replyTo: Buffer.from(replyKey.publicKey).toString("base64url"),
    });
    await worker.process(ESCROW);
    const done = jobs.get(ESCROW) as PaidJob;
    expect(done.status).toBe("delivered");
    expect(done.result).toBeUndefined();
    expect(JSON.stringify(done)).not.toContain("private brief");
    expect(openResult(replyKey, agent.address, ESCROW, done.sealed)).toMatchObject({
      result: "The private brief.",
      reference: "brief-1",
    });
    expect(() => openResult(generateKeypair(), agent.address, ESCROW, done.sealed)).toThrow(
      SealError,
    );
    expect(() => openResult(replyKey, agent.address, `0x${"00".repeat(32)}`, done.sealed)).toThrow(
      SealError,
    );
  });

  it("a job with no reply key delivers as it always did", async () => {
    const jobs = new Map<string, PaidJob>();
    const store = {
      get: (k: string) => jobs.get(k),
      set: (k: string, v: PaidJob) => void jobs.set(k, v),
      all: () => [...jobs],
    };
    const worker = new JobWorker({
      registry: {
        getEscrow: async () => ({ state: "held" }),
        markDelivered: async () => ({ transactionHash: "0xdel" }),
      } as never,
      agent,
      supplier: {
        book: async () => ({ bookingId: "b", result: "Plain." }),
        cancel: async () => {},
      },
      market: { delivery: vi.fn(async () => ({})) } as never,
      jobs: store as never,
      quotes: { get: () => ({ key: QUOTE }) } as never,
    });
    jobs.set(ESCROW, {
      escrowId: ESCROW,
      quoteKey: QUOTE,
      task: "t",
      guest: GUEST,
      status: "held",
      startsAt: 0,
    });
    await worker.process(ESCROW);
    expect(jobs.get(ESCROW)?.result).toBe("Plain.");
  });
});
