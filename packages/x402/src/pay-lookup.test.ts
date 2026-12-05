import { mandateDomain } from "@app/mandates";
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from "@x402/core/http";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { answerHash, payForAnswer } from "./pay-lookup";
import { ATM } from "./payload";

const REGISTRY = "0x3287ee420479437d57fcace38368c3df98e32737";
const AGENT = "0x00000000000000000000000000000000000000a1";
const REGISTRY_ID = "0.0.11329685";
const ESCROW_ID = `0x${"aa".repeat(32)}`;
const ids = {
  idOf: async () => REGISTRY_ID,
  evmAddress: async (id: string) => (id === REGISTRY_ID ? REGISTRY : AGENT),
};
const registry = {
  registry: REGISTRY,
  domain: () => mandateDomain(296, REGISTRY),
  escrowIdOf: async () => ESCROW_ID,
};
const base = {
  scheme: "exact",
  network: "hedera:testnet",
  asset: "0.0.429274",
  amount: "2000",
  maxTimeoutSeconds: 120,
};
const direct = {
  ...base,
  payTo: "0.0.4242",
  extra: { assetTransferMethod: ATM, executors: [REGISTRY_ID] },
};
const held = {
  ...base,
  payTo: REGISTRY_ID,
  extra: {
    assetTransferMethod: ATM,
    executors: [REGISTRY_ID],
    escrow: { payee: AGENT, undoSeconds: 0, deliverWithinSeconds: 600, reviewSeconds: 300 },
  },
};
const ANSWER = {
  title: "1 WETH = 3,000 USDC",
  lines: [{ label: "Price", value: "3,000" }],
  source: "x",
};

/** A lookup agent's /answer: a 402 offering both ways to pay, then the answer once paid. */
function agentFetch(accepts: object[]) {
  const paid: { accepted: { payTo: string } }[] = [];
  const f = vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const sig = req.headers.get("PAYMENT-SIGNATURE");
    if (!sig)
      return new Response("{}", {
        status: 402,
        headers: {
          "PAYMENT-REQUIRED": encodePaymentRequiredHeader({
            x402Version: 2,
            resource: { url: req.url },
            accepts,
          } as never),
        },
      });
    paid.push(decodePaymentSignatureHeader(sig) as never);
    return Response.json(
      { answer: ANSWER },
      {
        headers: {
          "PAYMENT-RESPONSE": encodePaymentResponseHeader({
            success: true,
            transaction: "0.0.5@9.9",
            network: "hedera:testnet",
          } as never),
        },
      },
    );
  });
  return { f: f as unknown as typeof fetch, paid };
}
const buy = (fetchImpl: typeof fetch, escrow?: object) =>
  payForAnswer({
    registry: registry as never,
    ids: ids as never,
    concierge: privateKeyToAccount(generatePrivateKey()),
    mandateId: 7n,
    ownerAccount: "0.0.1",
    endpoint: "http://agent",
    input: { base: "ETH" },
    expect: { maxAmount: 2000n, payee: AGENT },
    escrow,
    fetchImpl,
  });

describe("paying for a lookup into escrow", () => {
  it("takes the held option, returns the escrow it signed, and hashes the answer as it came", async () => {
    const { f, paid } = agentFetch([direct, held]);
    const signed = vi.fn();
    const r = await buy(f, { minReviewSeconds: 120, onSigned: signed });
    expect(paid[0]?.accepted.payTo).toBe(REGISTRY_ID);
    expect(signed).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "held", escrowId: ESCROW_ID }),
    );
    expect(r.payTx).toBe("0.0.5@9.9");
    expect(r.answerHash).toBe(answerHash(ANSWER));
  });

  it("without escrow, takes the first (direct) option as before", async () => {
    const { f, paid } = agentFetch([direct, held]);
    await buy(f);
    expect(paid[0]?.accepted.payTo).toBe("0.0.4242");
  });

  it("refuses to pay an agent that offers no escrow, and a review window shorter than agreed", async () => {
    const none = agentFetch([direct]);
    await expect(buy(none.f, {})).rejects.toThrow(/escrow/);
    expect(none.paid).toHaveLength(0);
    const short = agentFetch([direct, held]);
    await expect(buy(short.f, { minReviewSeconds: 600 })).rejects.toThrow(/review window/);
    expect(short.paid).toHaveLength(0);
  });
});
