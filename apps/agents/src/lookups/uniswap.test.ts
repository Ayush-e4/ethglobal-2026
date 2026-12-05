import { isAddress } from "viem";
import { describe, expect, it } from "vitest";
import { priceAnswer, type QuoterReader, show } from "./uniswap";
import { TOKENS, tokenBySymbol } from "./uniswap-tokens";

/** A fake quoter: direct WETH/USDC pools at 0.05% and 0.3%, and WBTC only through WETH. */
function fakeReader(): QuoterReader & { asked: unknown[] } {
  const asked: unknown[] = [];
  return {
    asked,
    block: async () => BigInt(24_000_000),
    async quote(path, amountIn) {
      asked.push(path);
      const gas = BigInt(120_000);
      if (typeof path === "string") {
        if (!path.includes("2260fac5")) throw new Error("no pool");
        return { amountOut: amountIn * BigInt(30) * BigInt(10 ** 10), gas }; // 1 WBTC = 30 WETH-ish
      }
      const fee = path.fee;
      if (path.tokenIn.startsWith("0xc02aaa") && path.tokenOut.startsWith("0xa0b869")) {
        if (fee === 500) return { amountOut: (amountIn * BigInt(3000)) / BigInt(10 ** 12), gas };
        if (fee === 3000) return { amountOut: (amountIn * BigInt(2990)) / BigInt(10 ** 12), gas };
      }
      throw new Error("no pool");
    },
  };
}

describe("token list", () => {
  it("every address is a valid address, and ETH means WETH", () => {
    for (const t of Object.values(TOKENS)) expect(isAddress(t.address)).toBe(true);
    expect(tokenBySymbol(" eth ")?.symbol).toBe("WETH");
    expect(tokenBySymbol("DOGE9")).toBeNull();
  });
});

describe("Uniswap price", () => {
  it("quotes the best direct route and names the next best", async () => {
    const a = await priceAnswer({ base: "eth", quote: "usdc" }, fakeReader());
    expect(a?.title).toMatch(/1\.00 ETH|1 WETH = 3,000\.00 USDC/);
    const line = (l: string) => a?.lines.find((x) => x.label === l)?.value;
    expect(line("Price")).toBe("1 WETH = 3,000.00 USDC");
    expect(line("Route")).toBe("WETH → 0.05% → USDC");
    expect(line("Next best")).toMatch(/0\.3%/);
    expect(line("Block")).toMatch(/24000000/);
    expect(a?.source).toMatch(/QuoterV2/);
  });

  it("routes through WETH when no direct pool exists", async () => {
    const reader = fakeReader();
    const a = await priceAnswer({ base: "WBTC", quote: "USDC", amount: 2 }, reader);
    expect(a?.lines.find((l) => l.label === "Route")?.value).toMatch(
      /WBTC → .* → WETH → .* → USDC/,
    );
  });

  it("is null (so never charged) for an unknown token, the same token, or no pool", async () => {
    expect(await priceAnswer({ base: "NOPE" }, fakeReader())).toBeNull();
    expect(await priceAnswer({ base: "USDC", quote: "usdc" }, fakeReader())).toBeNull();
    expect(await priceAnswer({ base: "UNI", quote: "LINK" }, fakeReader())).toBeNull();
  });

  it("shows prices at any size", () => {
    expect(show(3412.5)).toBe("3,412.50");
    expect(show(0.00001234)).toBe("0.00001234");
  });
});
