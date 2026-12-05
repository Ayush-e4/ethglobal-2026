import { aadFor, deriveKeypair, openJson, sealJson } from "@app/seal";
import { afterEach, describe, expect, it, vi } from "vitest";

const signed = {
  kind: "held" as const,
  mandateId: 7n,
  nonce: 1n,
  amount: 20_000n,
  payee: "0x00000000000000000000000000000000000000a1" as const,
  escrowId: `0x${"aa".repeat(32)}` as const,
};

// As pay-token.test.ts: the payment is x402's; the agent is a stub.
vi.mock("@x402/fetch", () => ({
  x402Client: class {
    register() {
      return this;
    }
  },
  wrapFetchWithPayment: (f: typeof fetch) => f,
  decodePaymentResponseHeader: () => ({ success: true, transaction: "0.0.5@1.2" }),
}));
vi.mock("@app/x402", async (orig) => ({
  ...(await orig<typeof import("@app/x402")>()),
  MandateClientScheme: class {
    constructor(o: { onSigned: (p: unknown) => void }) {
      o.onSigned(signed);
    }
  },
}));

import { payAgent } from "./pay";

afterEach(() => vi.unstubAllGlobals());

const agentSeal = deriveKeypair(new Uint8Array(32).fill(5), "agent");
const replyKey = deriveKeypair(new Uint8Array(32).fill(6), "hire");
const GUEST = {
  firstName: "Asha",
  lastName: "Rao",
  email: "asha@example.com",
  phone: "+911234567",
};
const pay = (sealed = true) =>
  payAgent({
    registry: {} as never,
    ids: {} as never,
    concierge: {} as never,
    mandateId: 7n,
    ownerAccount: "0.0.1",
    endpoint: "http://localhost:8807",
    quoteKey: "0xq",
    guest: GUEST as never,
    expect: { maxAmount: 20_000n, payee: signed.payee },
    ...(sealed
      ? { sealed: { agentKey: Buffer.from(agentSeal.publicKey).toString("base64url"), replyKey } }
      : {}),
  });

describe("booking an agent that publishes a sealing key", () => {
  it("sends the traveller sealed (never in the clear), and opens the sealed read token", async () => {
    let sent: { quote?: string; guest?: unknown; sealed?: never } = {};
    const readToken = "ef".repeat(32);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: unknown, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body));
        return Response.json(
          {
            status: "accepted",
            escrowId: signed.escrowId,
            startsAt: 1,
            jobUrl: `http://localhost:8807/jobs/${signed.escrowId}`,
            // the agent seals the token to the key that came with the booking
            sealed: sealJson(
              openJson<{ replyTo: string }>(
                agentSeal.secretKey,
                sent.sealed as never,
                aadFor("book", signed.payee, "0xq"),
              ).replyTo,
              { readToken },
              aadFor("book-reply", signed.payee, signed.escrowId),
            ),
          },
          { status: 202, headers: { "PAYMENT-RESPONSE": "x" } },
        );
      }),
    );
    const paid = await pay();
    expect(sent.guest).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain("asha@example.com");
    expect(paid.jobToken).toBe(readToken);
    const asked = openJson<{ input: { guest: unknown } }>(
      agentSeal.secretKey,
      sent.sealed as never,
      aadFor("book", signed.payee, "0xq"),
    );
    expect(asked.input.guest).toEqual(GUEST);
  });

  it("an agent with no key is booked the old way", async () => {
    let sent: { guest?: unknown; sealed?: unknown } = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: unknown, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body));
        return Response.json(
          {
            status: "accepted",
            escrowId: signed.escrowId,
            startsAt: 1,
            jobUrl: `http://localhost:8807/jobs/${signed.escrowId}`,
          },
          { status: 202, headers: { "PAYMENT-RESPONSE": "x" } },
        );
      }),
    );
    await pay(false);
    expect(sent.guest).toEqual(GUEST);
    expect(sent.sealed).toBeUndefined();
  });
});
