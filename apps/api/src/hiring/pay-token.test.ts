import { afterEach, describe, expect, it, vi } from "vitest";

const signed = {
  kind: "held" as const,
  mandateId: 7n,
  nonce: 1n,
  amount: 20_000n,
  payee: "0x00000000000000000000000000000000000000a1" as const,
  escrowId: `0x${"aa".repeat(32)}` as const,
};

// The payment itself is x402's (tested in @app/x402): here the agent is a stub, and the wrapper
// lets its answer through, so what is tested is what the payer does with /book's reply.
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

const pay = () =>
  payAgent({
    registry: {} as never,
    ids: {} as never,
    concierge: {} as never,
    mandateId: 7n,
    ownerAccount: "0.0.1",
    endpoint: "http://localhost:8807",
    quoteKey: "0xq",
    guest: { firstName: "A", lastName: "B", email: "a@b.co", phone: "+911234567" } as never,
    expect: { maxAmount: 20_000n, payee: signed.payee },
  });

const agentSays = (extra: Record<string, unknown>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        {
          status: "accepted",
          escrowId: signed.escrowId,
          startsAt: 1,
          jobUrl: `http://localhost:8807/jobs/${signed.escrowId}`,
          ...extra,
        },
        { status: 202, headers: { "PAYMENT-RESPONSE": "x" } },
      ),
    ),
  );

describe("paying an agent that keeps its jobs private", () => {
  it("takes the read token from /book's reply, as given", async () => {
    const readToken = "ef".repeat(32);
    agentSays({ readToken });
    expect((await pay()).jobToken).toBe(readToken);
  });

  it("has none for an agent that sends none, and drops one that isn't a token", async () => {
    agentSays({});
    expect((await pay()).jobToken).toBeNull();
    agentSays({ readToken: "short" });
    expect((await pay()).jobToken).toBeNull(); // the hire goes ahead: it just can't read the job
  });
});
