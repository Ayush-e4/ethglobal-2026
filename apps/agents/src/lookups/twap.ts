import { resolve } from "node:path";
import type { Answer, Service } from "@app/shared";
import {
  type Address,
  createPublicClient,
  fallback,
  http,
  parseAbi,
  type Transport,
  zeroAddress,
} from "viem";
import { mainnet } from "viem/chains";
import { z } from "zod";
import { FEE_TIERS, show } from "./uniswap";
import { TOKENS, type Token, tokenBySymbol } from "./uniswap-tokens";

/**
 * Uniswap TWAP: the same question as Uniswap Price (same skill, same form), answered another way.
 * Price reads the router's quote at this block (spot, with the best route). TWAP reads the pool's
 * own price oracle: the average price over the last 30 minutes, which one big trade in one block
 * cannot move much. A lookup agent.
 */
export const UNISWAP_TWAP = {
  env: "UNISWAP_TWAP",
  name: "Uniswap TWAP",
  port: 8811,
  feeUsd: "$0.0015",
  skill: "uniswap-price",
  title: "Price of a token on Uniswap, averaged over 30 minutes",
  description:
    "The 30-minute time-weighted average price of one crypto token in another (ETH, WBTC, UNI, LINK… in USDC, ETH…), read onchain from the Uniswap v3 pool oracle on Ethereum mainnet. It is slower to move than a live quote, so one large trade cannot swing it. It also shows the live pool price next to it. Paid per lookup.",
  service: {
    model: "Pay per lookup",
    promise:
      "The average price over the last 30 minutes from the deepest Uniswap v3 pool, or nothing charged if there is no pool with enough history.",
  } satisfies Service,
} as const;

export const WINDOW_SECONDS = 1800;
const FACTORY: Address = "0x1F98431c8aD98523631AE4a59f267346ea31F984"; // Uniswap v3 factory, mainnet
const WETH = TOKENS.WETH as Token;

export const factoryAbi = parseAbi([
  "function getPool(address a, address b, uint24 fee) view returns (address)",
]);
export const poolAbi = parseAbi([
  "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)",
  "function liquidity() view returns (uint128)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
]);

/** What the agent needs from the chain: pools, their oracle, and the block. */
export interface PoolReader {
  /** The pool for a pair at a fee tier, or null if there is none. */
  pool(a: Address, b: Address, fee: number): Promise<Address | null>;
  /** The pool's oracle over `window` seconds, its liquidity and its current tick. Throws if the oracle is too short. */
  state(
    pool: Address,
    window: number,
  ): Promise<{ tickCumulatives: [bigint, bigint]; liquidity: bigint; spotTick: number }>;
  block(): Promise<bigint>;
}

/** Reads the factory and pools over public RPCs (eth_call only: nothing is sent). */
export function viemPools(rpcUrls: string[], transport?: Transport): PoolReader {
  const client = createPublicClient({
    chain: mainnet,
    transport: transport ?? fallback(rpcUrls.map((u) => http(u, { timeout: 8_000 }))),
  });
  return {
    async pool(a, b, fee) {
      const p = await client.readContract({
        address: FACTORY,
        abi: factoryAbi,
        functionName: "getPool",
        args: [a, b, fee],
      });
      return p === zeroAddress ? null : p;
    },
    async state(pool, window) {
      const read = <F extends "observe" | "liquidity" | "slot0">(
        functionName: F,
        args?: unknown[],
      ) =>
        client.readContract({ address: pool, abi: poolAbi, functionName, args } as never) as never;
      const [obs, liquidity, slot] = await Promise.all([
        read("observe", [[window, 0]]) as Promise<readonly [readonly bigint[], unknown]>,
        read("liquidity") as Promise<bigint>,
        read("slot0") as Promise<readonly [bigint, number]>,
      ]);
      const [old, now] = obs[0] as [bigint, bigint];
      return { tickCumulatives: [old, now], liquidity, spotTick: Number(slot[1]) };
    },
    block: () => client.getBlockNumber(),
  };
}

/** The average tick over the window: rounded toward negative infinity, as Uniswap's own library does. */
export function averageTick(tickCumulatives: [bigint, bigint], window: number): number {
  const delta = tickCumulatives[1] - tickCumulatives[0];
  const w = BigInt(window);
  const avg = delta / w;
  return Number(delta < BigInt(0) && delta % w !== BigInt(0) ? avg - BigInt(1) : avg);
}

/** What one token of `from` is worth in `to` at a tick of the pool (token0 is the lower address). */
const priceAt = (tick: number, from: Token, to: Token) => {
  const token0IsFrom = from.address < to.address;
  const [d0, d1] = token0IsFrom ? [from.decimals, to.decimals] : [to.decimals, from.decimals];
  const token1PerToken0 = 1.0001 ** tick * 10 ** (d0 - d1);
  return token0IsFrom ? token1PerToken0 : 1 / token1PerToken0;
};

interface Leg {
  pool: Address;
  fee: number;
  from: Token;
  to: Token;
  twap: number; // 1 `from` in `to`, averaged over the window
  spot: number; // the same at the current tick
}

/** The deepest pool of the pair with enough oracle history, or null. */
async function bestLeg(r: PoolReader, from: Token, to: Token): Promise<Leg | null> {
  const found = await Promise.all(
    FEE_TIERS.map(async (fee) => {
      try {
        const pool = await r.pool(from.address, to.address, fee);
        if (!pool) return null;
        const s = await r.state(pool, WINDOW_SECONDS); // reverts if the pool's history is too short
        if (s.liquidity === BigInt(0)) return null;
        return {
          pool,
          fee,
          from,
          to,
          liquidity: s.liquidity,
          twap: priceAt(averageTick(s.tickCumulatives, WINDOW_SECONDS), from, to),
          spot: priceAt(s.spotTick, from, to),
        };
      } catch {
        return null;
      }
    }),
  );
  const ok = found.filter((x) => x !== null);
  ok.sort((a, b) => (a.liquidity === b.liquidity ? 0 : a.liquidity > b.liquidity ? -1 : 1));
  return ok[0] ?? null;
}

const pct = (fee: number) => `${fee / 10_000}%`;

/**
 * The answer: what `amount` of `base` is worth in `quote`, averaged over the last 30 minutes in
 * the deepest direct pool (or through WETH when there is none). Null if a token isn't one we
 * know, they're the same, or no pool has the history: so it is never charged for nothing.
 */
export async function twapAnswer(
  input: { base: string; quote?: string; amount?: number },
  reader: PoolReader,
): Promise<Answer | null> {
  const from = tokenBySymbol(input.base);
  const to = tokenBySymbol(input.quote ?? "USDC");
  const amount = input.amount ?? 1;
  if (!from || !to || from.address === to.address) return null;

  const direct = await bestLeg(reader, from, to);
  let legs: Leg[] = direct ? [direct] : [];
  if (!direct && from.address !== WETH.address && to.address !== WETH.address) {
    const [a, b] = await Promise.all([bestLeg(reader, from, WETH), bestLeg(reader, WETH, to)]);
    if (a && b) legs = [a, b];
  }
  if (legs.length === 0) return null;
  const twap = legs.reduce((p, l) => p * l.twap, 1);
  const spot = legs.reduce((p, l) => p * l.spot, 1);
  if (!Number.isFinite(twap) || twap <= 0) return null;
  const block = await reader.block().catch(() => null);
  const drift = ((spot - twap) / twap) * 100;
  const route = legs
    .map((l) => `${l.from.symbol} → ${pct(l.fee)} → ${l.to.symbol}`)
    .join(", then ");

  return {
    title: `${show(amount)} ${from.symbol} = ${show(amount * twap)} ${to.symbol}, 30-minute average on Uniswap v3`,
    lines: [
      { label: "TWAP price", value: `1 ${from.symbol} = ${show(twap)} ${to.symbol}` },
      {
        label: "Quoted",
        value: `${show(amount)} ${from.symbol} → ${show(amount * twap)} ${to.symbol}`,
      },
      {
        label: "Method",
        value: `${WINDOW_SECONDS / 60}-min TWAP from the ${legs.map((l) => pct(l.fee)).join(" and ")} pool${legs.length > 1 ? "s" : ""} (pool oracle observe())`,
      },
      { label: "Route", value: route },
      {
        label: "Live pool price",
        value: `1 ${from.symbol} = ${show(spot)} ${to.symbol} (${drift >= 0 ? "+" : ""}${drift.toFixed(2)}% vs the average)`,
      },
      ...legs.map((l) => ({ label: `Pool ${pct(l.fee)}`, value: l.pool })),
      ...(block !== null ? [{ label: "Block", value: `Ethereum mainnet #${block}` }] : []),
    ],
    source:
      "Uniswap v3 pool oracle (observe), Ethereum mainnet (onchain read; not a tradeable quote)",
  };
}

export function loadTwapConfig(env: Record<string, string | undefined> = process.env) {
  const setup = "run pnpm --filter @app/agents agents-setup";
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== "")); // "" = not set
  const e = z
    .object({
      UNISWAP_TWAP_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, setup),
      UNISWAP_TWAP_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/, setup),
      UNISWAP_TWAP_PORT: z.coerce.number().default(UNISWAP_TWAP.port),
      UNISWAP_TWAP_URL: z.url().optional(),
      UNISWAP_RPC_URLS: z
        .string()
        .default("https://ethereum-rpc.publicnode.com,https://eth.llamarpc.com"),
      FACILITATOR_URL: z.url().default("http://localhost:8790"),
      MARKET_URL: z.url().default("http://localhost:8787"),
      MANDATE_REGISTRY_ID: z
        .string()
        .regex(/^0\.0\.\d+$|^off$/)
        .optional(),
    })
    .parse(set);
  return {
    id: "uniswap-twap" as const,
    ...UNISWAP_TWAP,
    key: e.UNISWAP_TWAP_PRIVATE_KEY as `0x${string}`,
    accountId: e.UNISWAP_TWAP_ACCOUNT_ID,
    port: e.UNISWAP_TWAP_PORT,
    publicUrl: e.UNISWAP_TWAP_URL ?? `http://localhost:${e.UNISWAP_TWAP_PORT}`,
    rpcUrls: e.UNISWAP_RPC_URLS.split(",")
      .map((u) => u.trim())
      .filter(Boolean),
    facilitatorUrl: e.FACILITATOR_URL,
    marketUrl: e.MARKET_URL,
    registryId: e.MANDATE_REGISTRY_ID === "off" ? undefined : e.MANDATE_REGISTRY_ID,
    dataDir: resolve(import.meta.dirname, "../../.data"),
  };
}
