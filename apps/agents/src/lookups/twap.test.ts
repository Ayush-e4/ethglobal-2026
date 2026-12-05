import {
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  type Hex,
  toHex,
  zeroAddress,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  averageTick,
  factoryAbi,
  type PoolReader,
  poolAbi,
  twapAnswer,
  UNISWAP_TWAP,
  viemPools,
} from "./twap";
import { UNISWAP_FORM, UNISWAP_PRICE } from "./uniswap";

const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const WBTC = "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599";
const tickFor = (ratio: number) => Math.round(Math.log(ratio) / Math.log(1.0001));

interface FakePool {
  pair: [string, string];
  fee: number;
  liquidity: bigint;
  tick: number; // the average over the window
  spot: number;
  short?: boolean; // oracle history too short: observe reverts
}
// 1 ETH = 3000 USDC (USDC is token0: raw token1/token0 = 1e12 / 3000). 1 WBTC = 30 WETH (WBTC token0).
const POOLS: Record<string, FakePool> = {
  "0x00000000000000000000000000000000000000a1": {
    pair: [USDC, WETH],
    fee: 500,
    liquidity: 1000n,
    tick: tickFor(1e12 / 3000),
    spot: tickFor(1e12 / 3000) + 20, // WETH per USDC up 0.2%: ETH a bit cheaper right now
  },
  "0x00000000000000000000000000000000000000a2": {
    pair: [USDC, WETH],
    fee: 3000,
    liquidity: 10n,
    tick: tickFor(1e12 / 2000),
    spot: tickFor(1e12 / 2000),
  },
  "0x00000000000000000000000000000000000000b1": {
    pair: [WBTC, WETH],
    fee: 3000,
    liquidity: 500n,
    tick: tickFor(30e10),
    spot: tickFor(30e10),
  },
};

/** An Ethereum node that knows the factory and the pools above, speaking raw JSON-RPC. */
function fakeNode(pools: Record<string, FakePool> = POOLS) {
  const calls: string[] = [];
  const transport = custom({
    async request({ method, params }: { method: string; params?: unknown }) {
      if (method === "eth_blockNumber") return toHex(24_000_000);
      if (method !== "eth_call") throw new Error(`unexpected ${method}`);
      const { to, data } = (params as [{ to: string; data: Hex }])[0];
      const at = to.toLowerCase();
      const pool = pools[at];
      if (!pool) {
        const { args } = decodeFunctionData({ abi: factoryAbi, data });
        const [a, b, fee] = args as [string, string, number];
        const hit = Object.entries(pools).find(
          ([, p]) => p.fee === fee && [a, b].every((x) => p.pair.includes(x.toLowerCase())),
        );
        calls.push("getPool");
        return encodeFunctionResult({
          abi: factoryAbi,
          functionName: "getPool",
          result: (hit?.[0] ?? zeroAddress) as `0x${string}`,
        });
      }
      const { functionName } = decodeFunctionData({ abi: poolAbi, data });
      calls.push(functionName);
      if (functionName === "observe") {
        if (pool.short) throw new Error("execution reverted: OLD");
        return encodeFunctionResult({
          abi: poolAbi,
          functionName,
          result: [
            [0n, BigInt(pool.tick) * 1800n],
            [0n, 0n],
          ],
        });
      }
      if (functionName === "liquidity")
        return encodeFunctionResult({ abi: poolAbi, functionName, result: pool.liquidity });
      return encodeFunctionResult({
        abi: poolAbi,
        functionName: "slot0",
        result: [0n, pool.spot, 0, 100, 100, 0, true],
      });
    },
  });
  return { transport, calls };
}

describe("averageTick", () => {
  it("rounds toward negative infinity, like Uniswap's own library", () => {
    expect(averageTick([0n, 1800n * 100n], 1800)).toBe(100);
    expect(averageTick([0n, -1800n * 100n - 1n], 1800)).toBe(-101);
    expect(averageTick([0n, 1800n * 100n + 1n], 1800)).toBe(100);
  });
});

describe("Uniswap TWAP", () => {
  it("competes on the same skill and form as Uniswap Price, at its own price", () => {
    expect(UNISWAP_TWAP.skill).toBe(UNISWAP_PRICE.skill);
    expect(UNISWAP_FORM.required).toEqual(["base"]);
    expect(UNISWAP_TWAP.feeUsd).not.toBe(UNISWAP_PRICE.feeUsd);
  });

  it("reads the deepest pool over a fake node: the average, the live price, the method", async () => {
    const { transport } = fakeNode();
    const a = await twapAnswer({ base: "eth", quote: "usdc" }, viemPools([], transport));
    const line = (l: string) => a?.lines.find((x) => x.label === l)?.value;
    expect(line("TWAP price")).toMatch(/^1 WETH = 3,000\.\d\d USDC$/);
    expect(line("Method")).toBe("30-min TWAP from the 0.05% pool (pool oracle observe())");
    expect(line("Live pool price")).toMatch(/\(-0\.20% vs the average\)/);
    expect(line("Pool 0.05%")?.toLowerCase()).toBe("0x00000000000000000000000000000000000000a1");
    expect(line("Block")).toMatch(/24000000/);
    expect(a?.source).toMatch(/pool oracle/);
  });

  it("scales by the amount and flips the pair", async () => {
    const { transport } = fakeNode();
    const a = await twapAnswer(
      { base: "USDC", quote: "ETH", amount: 3000 },
      viemPools([], transport),
    );
    expect(a?.lines.find((l) => l.label === "Quoted")?.value).toMatch(
      /^3,000\.00 USDC → (0\.9999\d*|1) WETH$/,
    );
  });

  it("goes through WETH when there is no direct pool", async () => {
    const { transport } = fakeNode();
    const a = await twapAnswer({ base: "WBTC", quote: "USDC" }, viemPools([], transport));
    expect(a?.lines.find((l) => l.label === "Route")?.value).toBe(
      "WBTC → 0.3% → WETH, then WETH → 0.05% → USDC",
    );
    expect(a?.lines.find((l) => l.label === "TWAP price")?.value).toMatch(
      /^1 WBTC = 90,0\d\d\.\d\d USDC$/,
    );
  });

  it("skips a pool whose oracle history is too short", async () => {
    const pools = structuredClone(POOLS);
    (pools["0x00000000000000000000000000000000000000a1"] as FakePool).short = true;
    const a = await twapAnswer(
      { base: "ETH", quote: "USDC" },
      viemPools([], fakeNode(pools).transport),
    );
    expect(a?.lines.find((l) => l.label === "Method")?.value).toMatch(/0\.3% pool/);
  });

  it("is null (so never charged) for an unknown token, the same token, or no pool", async () => {
    const reader = viemPools([], fakeNode().transport);
    expect(await twapAnswer({ base: "NOPE" }, reader)).toBeNull();
    expect(await twapAnswer({ base: "USDC", quote: "usdc" }, reader)).toBeNull();
    expect(await twapAnswer({ base: "UNI", quote: "LINK" }, reader)).toBeNull();
  });

  it("works against any reader (the interface the agent needs)", async () => {
    const reader: PoolReader = {
      pool: async () => null,
      state: async () => {
        throw new Error("no");
      },
      block: async () => 1n,
    };
    expect(await twapAnswer({ base: "ETH" }, reader)).toBeNull();
  });
});
