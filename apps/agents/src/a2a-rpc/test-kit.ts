import type { AddressInfo } from "node:net";
import { mandateDomain } from "@app/mandates";
import { facilitatorApp, MandateClientScheme, NETWORK } from "@app/x402";
import { serve } from "@hono/node-server";
import { x402Facilitator } from "@x402/core/facilitator";
import { x402Client } from "@x402/fetch";
import { Hono } from "hono";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { vi } from "vitest";
import { paidJobRoutes } from "../jobs/routes";
import { inputOf, sealedHttp } from "../sealed-http";
import type { AgentSealing } from "../sealing";
import { a2aRoutes } from "./routes";
import type { Task, TaskRecord } from "./types";

export const REGISTRY = "0x3287ee420479437d57fcace38368c3df98e32737";
export const REGISTRY_ID = "0.0.11329685";
export const agent = privateKeyToAccount(generatePrivateKey());
export const PUBLIC = "https://shiki.example/a/scout";
export const QUOTE = `0x${"ab".repeat(32)}` as const;
export const FORM = {
  type: "object" as const,
  properties: { topic: { type: "string" as const, maxLength: 200 } },
  required: ["topic"],
};
export const mem = <T>() => {
  const m = new Map<string, T>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: T) => void m.set(k, v),
    all: () => [...m],
  } as never as import("../store").JsonStore<T>;
};

/** A stub facilitator over HTTP, so the real x402 resource server runs against it. */
export async function stubFacilitator() {
  const state = { valid: true };
  const settled = vi.fn(async (..._a: unknown[]) => ({
    success: true as const,
    transaction: "0.0.5@9.9",
    network: "hedera:testnet" as const,
    payer: "0.0.1",
  }));
  const f = new x402Facilitator().register("hedera:testnet", {
    scheme: "exact",
    caipFamily: "hedera:*",
    getExtra: () => ({ assetTransferMethods: ["transferExecutor"], executors: [REGISTRY_ID] }),
    getSigners: () => ["0.0.30"],
    verify: async () => ({ isValid: true, payer: "0.0.1" }),
    settle: async (...a: unknown[]) =>
      state.valid
        ? settled(...a)
        : {
            success: false,
            errorReason: "invalid_signature",
            transaction: "",
            network: "hedera:testnet",
          },
  } as never);
  const server = serve({ fetch: facilitatorApp(f).fetch, port: 0 });
  await new Promise((r) => server.once("listening", r));
  return {
    state,
    settled,
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}

/** A booking agent (Scout-shaped): GET /quote, the real POST /book, and /a2a on top. */
export function bookingAgent(
  facilitatorUrl: string,
  tasks = mem<TaskRecord>(),
  escrowOver: Record<string, unknown> = {}, // what the escrow on-chain says, over the offered terms
  sealing?: AgentSealing, // set: the agent takes sealed quotes and bookings (sealed-http.ts)
) {
  const jobs = mem<never>();
  const quotes = mem<never>();
  const worker = {
    schedule: vi.fn(),
    cancelBooking: vi.fn(),
    onDispute: vi.fn(),
    refundRejected: vi.fn(async () => "0xrefund"),
  };
  const registry = {
    getEscrow: async () => {
      const now = Math.floor(Date.now() / 1000);
      return {
        state: "held",
        payee: agent.address,
        amount: 20_000n,
        startsAt: BigInt(now + 60),
        deliverBy: BigInt(now + 60 + 3600),
        reviewSeconds: 600,
        ...escrowOver,
      };
    },
  };
  const app = new Hono();
  sealedHttp(app, sealing);
  app.get("/quote", (c) => {
    const q = inputOf(c);
    if (!q.topic) return c.json({ error: "bad_request", issues: ["topic is required"] }, 400);
    if (q.topic === "nothing") return c.json({ offers: [], reason: "Not my topic." });
    quotes.set(QUOTE, { key: QUOTE, task: "research", expiresAtMs: Date.now() + 60_000 } as never);
    return c.json({ offers: [{ key: QUOTE, feeUnits: "20000", summary: "A short brief" }] });
  });
  paidJobRoutes(app, {
    config: {
      feeUsd: "$0.02",
      registryId: REGISTRY_ID,
      facilitatorUrl,
      publicUrl: PUBLIC,
      terms: { undoSeconds: 60, deliverWithinSeconds: 3600, reviewSeconds: 600 },
    },
    registry: registry as never,
    payee: agent.address,
    quotes: quotes as never,
    jobs: jobs as never,
    worker: worker as never,
    what: "Write the brief.",
  });
  a2aRoutes(app, { tasks, form: FORM, skill: "research", publicUrl: PUBLIC, sealing });
  return { app, jobs, worker, tasks };
}

/** What a buyer does with the payment terms: signs one option (the held one) into a PaymentPayload. */
export async function signTerms(terms: unknown, escrowOnly = true) {
  const registry = {
    registry: REGISTRY,
    domain: () => mandateDomain(296, REGISTRY),
    escrowIdOf: async () => `0x${"aa".repeat(32)}`,
  };
  const ids = {
    idOf: async () => REGISTRY_ID,
    evmAddress: async (id: string) => (id === REGISTRY_ID ? REGISTRY : agent.address),
  };
  const scheme = new MandateClientScheme({
    expect: {
      maxAmount: 1_000_000n,
      payee: agent.address,
      escrowOnly,
      minReviewSeconds: 600,
    },
    agent: privateKeyToAccount(generatePrivateKey()),
    mandateId: 7n,
    owner: "0.0.1",
    registry: registry as never,
    ids: ids as never,
    minUndoSeconds: 30,
  });
  const held = (_v: number, options: { extra?: { escrow?: unknown } }[]) =>
    options.find((o) => o.extra?.escrow) ?? (options[0] as never);
  return new x402Client(held as never)
    .register(NETWORK, scheme)
    .createPaymentPayload(terms as never);
}

let n = 0;
export async function rpc(app: Hono, method: string, params?: unknown, raw?: string) {
  const res = await app.request("/a2a", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ?? JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }),
  });
  return (await res.json()) as {
    id: unknown;
    result?: Task;
    error?: { code: number; message: string };
  };
}

export const userMessage = (parts: unknown[], extra: object = {}) => ({
  message: { kind: "message", role: "user", messageId: `m${++n}`, parts, ...extra },
});
