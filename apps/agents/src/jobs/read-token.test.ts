import { describe, expect, it, vi } from "vitest";

// The payment gate is x402's: here it lets the request through, so /book's own work is tested.
vi.mock("@x402/hono", () => ({
  paymentMiddleware: () => async (_c: unknown, next: () => Promise<void>) => next(),
  x402ResourceServer: class {
    register() {
      return this;
    }
  },
}));

vi.mock("../escrow-id", () => ({
  escrowIdFromHeader: () => ({ escrowId: `0x${"ab".repeat(32)}`, mandateId: 1n }),
}));

import { Hono } from "hono";
import type { Hex } from "viem";
import { newReadToken, readAllowed } from "./read-token";
import { paidJobRoutes } from "./routes";

const ESCROW = `0x${"ab".repeat(32)}` as Hex;
const QUOTE = `0x${"cd".repeat(32)}` as Hex;

function build(privateReads: boolean) {
  const jobs = new Map<string, unknown>();
  const quotes = new Map<string, unknown>([
    [QUOTE, { key: QUOTE, task: "t1", expiresAtMs: Date.now() + 60_000 }],
  ]);
  const app = new Hono();
  paidJobRoutes(app, {
    config: {
      feeUsd: "$0.01",
      registryId: "0.0.1",
      facilitatorUrl: "http://localhost:1",
      publicUrl: "https://agent.test",
      terms: { undoSeconds: 30, deliverWithinSeconds: 600, reviewSeconds: 60 },
    },
    registry: {
      getEscrow: async () => ({
        state: "held",
        payee: "0xPayee",
        amount: 10n ** 12n,
        startsAt: 1000n,
        deliverBy: 1600n,
        reviewSeconds: 60,
        mandateId: 1n,
      }),
    } as never,
    payee: "0xPayee",
    quotes: quotes as never,
    jobs: jobs as never,
    worker: { schedule: () => {} } as never,
    what: "Do it.",
    privateReads,
  });
  return { app, jobs };
}

const sig = Buffer.from(JSON.stringify({ payload: { escrowId: ESCROW } })).toString("base64");
const book = (app: Hono) =>
  app.request("/book", {
    method: "POST",
    headers: { "content-type": "application/json", "x-quote": QUOTE, "PAYMENT-SIGNATURE": sig },
    body: JSON.stringify({
      quote: QUOTE,
      guest: { firstName: "A", lastName: "B", email: "a@b.co", phone: "+911234567" },
    }),
  });

describe("the read token", () => {
  it("is 32 random bytes, kept only as a sha256, checked as a Bearer", () => {
    const a = newReadToken();
    expect(a.token).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toBe(a.token);
    expect(newReadToken().token).not.toBe(a.token);
    const job = { readTokenHash: a.hash };
    expect(readAllowed(job, `Bearer ${a.token}`)).toBe(true);
    expect(readAllowed(job, a.token)).toBe(false);
    expect(readAllowed(job, `Bearer ${"1".repeat(64)}`)).toBe(false);
    expect(readAllowed({}, `Bearer ${a.token}`)).toBe(false);
    expect(readAllowed(undefined, `Bearer ${a.token}`)).toBe(false);
    expect(readAllowed(job, undefined)).toBe(false);
  });
});

describe("POST /book on a private-reads agent", () => {
  it("returns the token once and stores only its hash", async () => {
    const t = build(true);
    const res = await book(t.app);
    expect(res.status).toBe(202);
    const body = (await res.json()) as { readToken: string };
    expect(body.readToken).toMatch(/^[0-9a-f]{64}$/);
    const stored = [...t.jobs.values()][0] as { readTokenHash: string };
    expect(readAllowed(stored, `Bearer ${body.readToken}`)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(body.readToken);
    const job = (await (await t.app.request(`/jobs/${ESCROW}`)).json()) as Record<string, unknown>;
    expect(job.readTokenHash).toBeUndefined();
    expect(Object.keys(job).sort()).toEqual(["escrowId", "status"]);
  });

  it("issues no token on an agent whose jobs are not private", async () => {
    const t = build(false);
    const body = (await (await book(t.app)).json()) as Record<string, unknown>;
    expect(body.readToken).toBeUndefined();
    const job = (await (await t.app.request(`/jobs/${ESCROW}`)).json()) as Record<string, unknown>;
    expect(job.task).toBe("t1");
  });
});
