import { describe, expect, it } from "vitest";
import type { QuoterReader } from "../lookups/uniswap";
import type { Luna } from "../scout/inference";
import { tokenIn, writeBrief } from "./brief";

const quoter: QuoterReader = {
  block: async () => 24_000_000n,
  quote: async (path, amountIn) => {
    if (typeof path === "string") throw new Error("no pool");
    if (path.fee !== 500) throw new Error("no pool");
    return { amountOut: (amountIn * 3000n) / 10n ** 12n, gas: 100_000n };
  },
};
const usage = { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 };
const lunaSaying = (text: string, seen: string[] = []): Luna => ({
  respond: async (req) => {
    seen.push(req.input);
    return { text, usage };
  },
});

describe("tokenIn", () => {
  it("finds the first token with deep liquidity, not a stablecoin", () => {
    expect(tokenIn("ETH against BTC today")).toBe("WETH");
    expect(tokenIn("Uniswap Labs and the UNI token")).toBe("UNI");
    expect(tokenIn("USDC and the dollar")).toBeNull();
    expect(tokenIn("the history of tulips")).toBeNull();
  });
});

describe("writeBrief", () => {
  it("gives the model the live price it read itself, and keeps a 'did not check' line", async () => {
    const seen: string[] = [];
    const out = await writeBrief("ETH today", {
      luna: lunaSaying("ETH is near 3,000 USDC. What I did not check: news.", seen),
      quoter,
    });
    expect(seen[0]).toMatch(/1 WETH = 3,000\.00 USDC/);
    expect(out).toMatch(/What I did not check: news\./);
  });

  it("adds the 'did not check' line when the model forgot it", async () => {
    const out = await writeBrief("tulips", { luna: lunaSaying("A short note."), quoter });
    expect(out).toMatch(/^A short note\.\n\nWhat I did not check:/);
  });

  it("still writes when the price read fails, and says so to the model", async () => {
    const seen: string[] = [];
    const broken: QuoterReader = { ...quoter, quote: async () => Promise.reject(new Error("rpc")) };
    await writeBrief("LINK", { luna: lunaSaying("ok", seen), quoter: broken });
    expect(seen[0]).toMatch(/No live price could be read for LINK/);
  });

  it("throws (so the fee is refunded) when the model fails or says nothing", async () => {
    const failing: Luna = { respond: async () => Promise.reject(new Error("HTTP 500")) };
    await expect(writeBrief("ETH", { luna: failing, quoter })).rejects.toThrow(/HTTP 500/);
    await expect(writeBrief("ETH", { luna: lunaSaying(""), quoter })).rejects.toThrow(/no text/);
  });
});
