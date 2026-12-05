import type { AddressInfo } from "node:net";
import { mandateDomain } from "@app/mandates";
import { facilitatorApp, MandateClientScheme, NETWORK } from "@app/x402";
import { serve } from "@hono/node-server";
import { x402Facilitator } from "@x402/core/facilitator";
import { x402Client } from "@x402/fetch";
import type { Hono } from "hono";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { PUBLIC_REGISTRY } from "./config";

/**
 * Test helpers for an agent built with the kit: the real x402 resource server (the one your
 * agent runs) against a stub facilitator that accepts every payment, a registry that says the
 * escrow is held, and a buyer that signs the 402 terms the way Shikigami's concierge does. No
 * network, no Hedera, no transactions.
 */

/** An x402 facilitator over HTTP that verifies and settles anything. Close `server` when done. */
export async function stubFacilitator() {
  const f = new x402Facilitator().register("hedera:testnet", {
    scheme: "exact",
    caipFamily: "hedera:*",
    getExtra: () => ({
      assetTransferMethods: ["transferExecutor"],
      executors: [PUBLIC_REGISTRY.id],
    }),
    getSigners: () => ["0.0.30"],
    verify: async () => ({ isValid: true, payer: "0.0.1" }),
    settle: async () => ({
      success: true,
      transaction: "0.0.5@9.9",
      network: "hedera:testnet",
      payer: "0.0.1",
    }),
  } as never);
  const server = serve({ fetch: facilitatorApp(f).fetch, port: 0 });
  await new Promise((r) => server.once("listening", r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

export interface FakeRegistryCalls {
  markDelivered: { escrowId: string; resultHash: string }[];
  refunds: string[];
}

/**
 * A MandateRegistry stand-in: every escrow is `held` for `payee` with a 60 s undo window already
 * over, the review window you pass, and the amount the buyer paid. `markDelivered` and `refund`
 * are recorded in `calls`.
 */
export function fakeRegistry(o: { payee: string; amount: bigint; reviewSeconds?: number }) {
  const calls: FakeRegistryCalls = { markDelivered: [], refunds: [] };
  let state = "held";
  const registry = {
    async getEscrow() {
      const now = Math.floor(Date.now() / 1000);
      return {
        state,
        payee: o.payee,
        amount: o.amount,
        mandateId: BigInt(7),
        startsAt: BigInt(now + 60),
        deliverBy: BigInt(now + 60 + 600),
        reviewSeconds: o.reviewSeconds ?? 600,
      };
    },
    async getMandate() {
      return { owner: "0x0", agent: "0x0" };
    },
    async markDelivered(_agent: unknown, escrowId: string, resultHash: string) {
      calls.markDelivered.push({ escrowId, resultHash });
      state = "delivered";
      return { transactionHash: "0xdelivered" };
    },
    async refund(_agent: unknown, escrowId: string) {
      calls.refunds.push(escrowId);
      state = "refunded";
      return { transactionHash: "0xrefund" };
    },
  };
  return { registry, calls };
}

/**
 * What a buyer does with a 402's terms: signs the escrow option into a PaymentPayload (the
 * `PAYMENT-SIGNATURE` header's content).
 */
export async function signTerms(terms: unknown, o: { payee: Hex; maxAmount?: bigint }) {
  const registry = {
    registry: PUBLIC_REGISTRY.address,
    domain: () => mandateDomain(296, PUBLIC_REGISTRY.address),
    escrowIdOf: async () => `0x${"aa".repeat(32)}`, // the real id is derived from the signed terms
  };
  const ids = {
    idOf: async () => PUBLIC_REGISTRY.id,
    evmAddress: async (id: string) =>
      id === PUBLIC_REGISTRY.id ? PUBLIC_REGISTRY.address : o.payee,
  };
  const scheme = new MandateClientScheme({
    expect: {
      maxAmount: o.maxAmount ?? 1_000_000n,
      payee: o.payee,
      escrowOnly: true,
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
    options.find((x) => x.extra?.escrow) ?? (options[0] as never);
  return new x402Client(held as never)
    .register(NETWORK, scheme)
    .createPaymentPayload(terms as never);
}

/**
 * A whole hire against `app`: quote, ask to book (402), sign the terms, book again with the
 * payment. Returns the quote's key and `/book`'s answer: on 202, `body.escrowId` is the job.
 */
export async function hire(app: Hono, o: { payee: Hex; query: Record<string, string> }) {
  const q = (await (
    await app.request(`/quote?${new URLSearchParams({ task: "t1", ...o.query })}`)
  ).json()) as { offers: { key: string }[] };
  const key = q.offers[0]?.key;
  if (!key) throw new Error("the agent made no offer");
  const body = JSON.stringify({
    quote: key,
    guest: {
      firstName: "Test",
      lastName: "Buyer",
      email: "buyer@example.com",
      phone: "0000000000",
    },
  });
  const headers = { "content-type": "application/json", "x-quote": key };
  const unpaid = await app.request("/book", { method: "POST", headers, body });
  if (unpaid.status !== 402) throw new Error(`expected 402, got ${unpaid.status}`);
  const required = JSON.parse(atob(unpaid.headers.get("PAYMENT-REQUIRED") ?? "e30="));
  const payload = await signTerms(required, o);
  const paid = await app.request("/book", {
    method: "POST",
    headers: { ...headers, "PAYMENT-SIGNATURE": btoa(JSON.stringify(payload)) },
    body,
  });
  return { quote: key, status: paid.status, body: (await paid.json()) as Record<string, unknown> };
}

/** Whether the agent's own key signed an offer for a task: what the market's review checks. */
export { offerSigned } from "@app/records";
