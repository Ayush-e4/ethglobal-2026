import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { JsonStore } from "../store";
import type { Hire } from "./config";
import { Ledger, type StoredLine } from "./ledger";
import { Researcher } from "./research";
import { type ScoutQuote, scoutQuote, scoutSupplier } from "./supplier";

const agent = privateKeyToAccount(generatePrivateKey());
const JOB = `0x${"cd".repeat(32)}` as const;
const mem = <T>() => {
  const m = new Map<string, T>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: T) => void m.set(k, v),
    all: () => [...m],
  } as unknown as JsonStore<T>;
};
const hire = (name: string, fee: number): Hire => ({
  skill: "uniswap-price",
  name,
  endpoint: `http://${name}`,
  accountId: "0.0.11",
  feeUnits: BigInt(fee),
});
const usage = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 200 };

describe("a brief that shops for its supplier", () => {
  it("pays the agent it chose, at the price it chose it for, and prices the job on its books", async () => {
    const ledger = new Ledger({ store: mem<StoredLine>(), account: agent, topic: null });
    const twap = hire("Uniswap TWAP", 1500);
    const pick = vi.fn(async () => ({ hire: twap, verdict: { ok: true, reason: "approved" } }));
    const pay = vi.fn(async () => ({
      answer: {
        title: "1 WETH = 3,000 USDC",
        lines: [{ label: "Route", value: "WETH → USDC" }],
        source: "TWAP",
      },
      payTx: "0.0.5@9.9",
      payee: `0x${"cd".repeat(20)}` as const,
    }));
    let n = 0;
    const luna = {
      respond: vi.fn(async () => ({
        text: n++ === 0 ? '{"lookups":[{"skill":"uniswap-price","base":"ETH"}]}' : "The brief.",
        usage,
      })),
    };
    const r = new Researcher({
      luna,
      ledger,
      hires: [],
      pay,
      verify: async () => ({ ok: false, reason: "unused" }),
      buyer: { pick },
    });
    const quote = {
      key: JOB,
      task: "research",
      topic: "ETH today",
      feeUnits: "15200",
      expectedCostUnits: "3200",
      expiresAtMs: Date.now() + 1000,
    } as ScoutQuote;
    const done = await scoutSupplier(r).book(quote, {} as never, "", { escrowId: JOB } as never);
    expect(done.result).toBe("The brief.");
    expect(pick).toHaveBeenCalledWith("uniswap-price", { base: "ETH" }, JOB);
    expect(pay).toHaveBeenCalledWith(twap, { base: "ETH" }, JOB);
    const lines = ledger.all().map((l) => l.record);
    expect(lines.find((l) => l.pricing)).toMatchObject({
      kind: "decision",
      description: "Priced this brief at 0.0152: expected costs 0.0032, margin 0.012",
      pricing: { feeUnits: "15200", expectedCostUnits: "3200", marginUnits: "12000" },
    });
    expect(lines.find((l) => l.category === "agent" && l.kind === "cost")?.amountUnits).toBe(
      "1500",
    );
    // decisions move no money: costs are the lookup and the two model calls only
    expect(ledger.totals().costUnits).toBe("1900");
  });

  it("charges the floor plus the quote's own price, which together are its fee", async () => {
    const quotes = mem<ScoutQuote>();
    const price = async () => ({ feeUnits: BigInt(15_200), expectedCostUnits: BigInt(3_200) });
    const q = await scoutQuote(
      { agent, quotes, feeUsd: "$0.02", floorUsd: "$0.012", price },
      { task: "research", topic: "ETH today" },
    );
    expect(q.feeUnits).toBe("15200");
    expect(q.priceUnits).toBe("3200"); // the floor 12000 + 3200 = the fee
    expect(q.expectedCostUnits).toBe("3200");
    // pricing broke: the listed fee, as before
    const fixed = await scoutQuote(
      {
        agent,
        quotes,
        feeUsd: "$0.02",
        floorUsd: "$0.012",
        price: async () => {
          throw new Error("x");
        },
      },
      { task: "research", topic: "ETH today" },
    );
    expect(fixed).toMatchObject({ feeUnits: "20000", priceUnits: "8000" });
    expect(fixed.expectedCostUnits).toBeUndefined();
  });
});
