import { describe, expect, it } from "vitest";
import { a2aUrl, hireOverA2A } from "./hire-a2a";

const terms = {
  x402Version: 2,
  accepts: [{ amount: "20000", payTo: "0.0.1", asset: "0.0.429274", extra: { escrow: {} } }],
};
const task = {
  id: "t1",
  contextId: "c1",
  status: {
    state: "input-required",
    message: {
      parts: [{ kind: "text", text: "Payment required: 0.02 USDC." }],
      metadata: { "x402.payment.status": "payment-required", "x402.payment.required": terms },
    },
  },
};
const server = (calls: { method: string; params: unknown }[]) =>
  (async (_u: unknown, init?: RequestInit) => {
    const req = JSON.parse(String(init?.body));
    calls.push({ method: req.method, params: req.params });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: task }));
  }) as unknown as typeof fetch;

describe("hiring over A2A", () => {
  it("--dry-run sends the request, reads the payment terms, and stops before paying", async () => {
    const calls: { method: string; params: unknown }[] = [];
    const lines: string[] = [];
    const r = await hireOverA2A({
      url: "https://x.example/a/scout/a2a",
      input: { topic: "ETH" },
      maxUnits: 50_000n,
      dryRun: true,
      log: (l) => lines.push(l),
      fetchImpl: server(calls),
    });
    expect(r).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "message/send" });
    expect(lines.join("\n")).toContain("DRY RUN: nothing was paid");
  });

  it("refuses a price above your limit", async () => {
    await expect(
      hireOverA2A({
        url: "u",
        input: {},
        maxUnits: 1n,
        dryRun: true,
        log: () => {},
        fetchImpl: server([]),
      }),
    ).rejects.toThrow(/above your limit/);
  });

  it("finds the endpoint from the card's url, or <base>/a2a for an older card", () => {
    expect(a2aUrl("https://h/a/scout/a2a", "https://h/a/scout")).toBe("https://h/a/scout/a2a");
    expect(a2aUrl("https://h/a/scout", "https://h/a/scout/")).toBe("https://h/a/scout/a2a");
  });
});
