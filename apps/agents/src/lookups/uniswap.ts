import { resolve } from "node:path";
import type { Answer, Form, Service } from "@app/shared";
import {
  type Address,
  createPublicClient,
  encodePacked,
  fallback,
  formatUnits,
  type Hex,
  http,
  parseUnits,
} from "viem";
import { mainnet } from "viem/chains";
import { z } from "zod";
import { TOKENS, type Token, tokenBySymbol } from "./uniswap-tokens";

/** The Uniswap price agent: "price of token X in token Y, and the route". A lookup agent. */
export const UNISWAP_PRICE = {
  env: "UNISWAP_PRICE",
  name: "Uniswap Price",
  port: 8806,
  feeUsd: "$0.002",
  skill: "uniswap-price",
  title: "Price of a token on Uniswap",
  description:
    "The live price of one crypto token in another (ETH, WBTC, UNI, LINK… in USDC, ETH…), quoted onchain from Uniswap v3's QuoterV2 on Ethereum mainnet, with the pool route and fee tiers it would trade through. Paid per lookup.",
  service: {
    model: "Pay per lookup",
    promise:
      "A live onchain quote from Uniswap v3 (the best route of direct and via-WETH pools), or nothing charged if the token isn't one I know.",
  } satisfies Service,
} as const;

/** Uniswap v3's QuoterV2 on Ethereum mainnet (docs.uniswap.org/contracts/v3/reference/deployments). */
export const QUOTER_V2: Address = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";
export const FEE_TIERS = [100, 500, 3000, 10000] as const;
const VIA_FEES = [500, 3000] as const; // the fee tiers tried on each leg of a route through WETH

export const UNISWAP_FORM: Form = {
  type: "object",
  properties: {
    base: {
      type: "string",
      maxLength: 12,
      description: "The token to price, by symbol (ETH is quoted as WETH)",
      examples: ["ETH", "WBTC", "UNI"],
    },
    quote: {
      type: "string",
      maxLength: 12,
      description: "The token to price it in (USDC if not given)",
      examples: ["USDC", "ETH"],
    },
    amount: {
      type: "number",
      minimum: 0.000001,
      maximum: 1000000,
      description: "How many of the base token to quote (1 if not given)",
    },
  },
  required: ["base"],
};

export function loadUniswapPriceConfig(env: Record<string, string | undefined> = process.env) {
  const setup = "run pnpm --filter @app/agents agents-setup";
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== "")); // "" = not set
  const e = z
    .object({
      UNISWAP_PRICE_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, setup),
      UNISWAP_PRICE_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/, setup),
      UNISWAP_PRICE_PORT: z.coerce.number().default(UNISWAP_PRICE.port),
      UNISWAP_PRICE_URL: z.url().optional(),
      // A public Ethereum mainnet RPC (no key). Comma-separated: tried in order.
      UNISWAP_RPC_URLS: z
        .string()
        .default("https://ethereum-rpc.publicnode.com,https://eth.llamarpc.com"),
      FACILITATOR_URL: z.url().default("http://localhost:8790"),
      MARKET_URL: z.url().default("http://localhost:8787"),
      // Set: it also accepts being paid into escrow (see docs/scout.md). "off" turns that off.
      MANDATE_REGISTRY_ID: z
        .string()
        .regex(/^0\.0\.\d+$|^off$/)
        .optional(),
    })
    .parse(set);
  return {
    id: "uniswap-price" as const,
    ...UNISWAP_PRICE,
    key: e.UNISWAP_PRICE_PRIVATE_KEY as `0x${string}`,
    accountId: e.UNISWAP_PRICE_ACCOUNT_ID,
    port: e.UNISWAP_PRICE_PORT,
    publicUrl: e.UNISWAP_PRICE_URL ?? `http://localhost:${e.UNISWAP_PRICE_PORT}`,
    rpcUrls: e.UNISWAP_RPC_URLS.split(",")
      .map((u) => u.trim())
      .filter(Boolean),
    facilitatorUrl: e.FACILITATOR_URL,
    marketUrl: e.MARKET_URL,
    registryId: e.MANDATE_REGISTRY_ID === "off" ? undefined : e.MANDATE_REGISTRY_ID,
    dataDir: resolve(import.meta.dirname, "../../.data"),
  };
}

const quoterAbi = [
  {
    type: "function",
    name: "quoteExactInputSingle",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "tokenIn", type: "address" },
          { name: "tokenOut", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "fee", type: "uint24" },
          { name: "sqrtPriceLimitX96", type: "uint160" },
        ],
      },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96After", type: "uint160" },
      { name: "initializedTicksCrossed", type: "uint32" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "quoteExactInput",
    stateMutability: "nonpayable",
    inputs: [
      { name: "path", type: "bytes" },
      { name: "amountIn", type: "uint256" },
    ],
    outputs: [
      { name: "amountOut", type: "uint256" },
      { name: "sqrtPriceX96AfterList", type: "uint160[]" },
      { name: "initializedTicksCrossedList", type: "uint32[]" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

/** What the agent needs from the chain: a quote for a path, and the block it was read at. */
export interface QuoterReader {
  /** amountOut (and the gas Uniswap estimates for the swap) for `amountIn` through `path`. */
  quote(
    path: Hex | { tokenIn: Address; tokenOut: Address; fee: number },
    amountIn: bigint,
  ): Promise<{ amountOut: bigint; gas: bigint }>;
  block(): Promise<bigint>;
}

/** Reads QuoterV2 over public RPCs (eth_call: the quoter is a simulation, nothing is sent). */
export function viemQuoter(rpcUrls: string[]): QuoterReader {
  const client = createPublicClient({
    chain: mainnet,
    transport: fallback(rpcUrls.map((u) => http(u, { timeout: 8_000 }))),
  });
  return {
    async quote(path, amountIn) {
      if (typeof path === "string") {
        const { result } = await client.simulateContract({
          address: QUOTER_V2,
          abi: quoterAbi,
          functionName: "quoteExactInput",
          args: [path, amountIn],
        });
        return { amountOut: result[0], gas: result[3] };
      }
      const { result } = await client.simulateContract({
        address: QUOTER_V2,
        abi: quoterAbi,
        functionName: "quoteExactInputSingle",
        args: [{ ...path, amountIn, sqrtPriceLimitX96: BigInt(0) }],
      });
      return { amountOut: result[0], gas: result[3] };
    },
    block: () => client.getBlockNumber(),
  };
}

const pct = (fee: number) => `${fee / 10_000}%`;
const WETH = TOKENS.WETH as Token;

interface Route {
  text: string; // "WBTC → 0.3% → WETH → 0.05% → USDC"
  amountOut: bigint;
  gas: bigint;
}

/** Every route worth asking: each direct pool, and two hops through WETH. */
async function routes(r: QuoterReader, from: Token, to: Token, amountIn: bigint) {
  const asks: Promise<Route>[] = [];
  for (const fee of FEE_TIERS)
    asks.push(
      r
        .quote({ tokenIn: from.address, tokenOut: to.address, fee }, amountIn)
        .then((q) => ({ text: `${from.symbol} → ${pct(fee)} → ${to.symbol}`, ...q })),
    );
  if (from.address !== WETH.address && to.address !== WETH.address)
    for (const f1 of VIA_FEES)
      for (const f2 of VIA_FEES)
        asks.push(
          r
            .quote(
              encodePacked(
                ["address", "uint24", "address", "uint24", "address"],
                [from.address, f1, WETH.address, f2, to.address],
              ),
              amountIn,
            )
            .then((q) => ({
              text: `${from.symbol} → ${pct(f1)} → WETH → ${pct(f2)} → ${to.symbol}`,
              ...q,
            })),
        );
  // A pool that doesn't exist reverts: it's simply not a route.
  const found = (await Promise.allSettled(asks))
    .flatMap((s) => (s.status === "fulfilled" ? [s.value] : []))
    .filter((x) => x.amountOut > BigInt(0));
  return found.sort((a, b) =>
    a.amountOut === b.amountOut ? 0 : a.amountOut > b.amountOut ? -1 : 1,
  );
}

/** 3,412.5 → "3,412.50"; 0.00001234 → "0.00001234": enough digits to be useful at any size. */
export function show(n: number): string {
  if (n >= 100)
    return n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  return String(Number(n.toPrecision(6)));
}

/**
 * The answer: what `amount` of `base` gets in `quote` on Uniswap v3 right now, the best route
 * and the next best. Null if a token isn't one we know, they're the same, or no pool has a price.
 */
export async function priceAnswer(
  input: { base: string; quote?: string; amount?: number },
  reader: QuoterReader,
): Promise<Answer | null> {
  const from = tokenBySymbol(input.base);
  const to = tokenBySymbol(input.quote ?? "USDC");
  const amount = input.amount ?? 1;
  if (!from || !to || from.address === to.address) return null;
  const amountIn = parseUnits(String(amount), from.decimals);
  if (amountIn === BigInt(0)) return null;
  const [found, block] = await Promise.all([
    routes(reader, from, to, amountIn),
    reader.block().catch(() => null),
  ]);
  const best = found[0];
  if (!best) return null;
  const out = Number(formatUnits(best.amountOut, to.decimals));
  const second = found[1];
  return {
    title: `${show(amount)} ${from.symbol} = ${show(out)} ${to.symbol} on Uniswap v3`,
    lines: [
      { label: "Price", value: `1 ${from.symbol} = ${show(out / amount)} ${to.symbol}` },
      { label: "Quoted", value: `${show(amount)} ${from.symbol} → ${show(out)} ${to.symbol}` },
      { label: "Route", value: best.text },
      ...(second
        ? [
            {
              label: "Next best",
              value: `${second.text} (${show(Number(formatUnits(second.amountOut, to.decimals)))} ${to.symbol})`,
            },
          ]
        : []),
      { label: "Swap gas", value: `about ${best.gas.toString()} gas` },
      ...(block !== null ? [{ label: "Block", value: `Ethereum mainnet #${block}` }] : []),
      { label: "Contract", value: `QuoterV2 ${QUOTER_V2}` },
    ],
    source:
      "Uniswap v3 QuoterV2, Ethereum mainnet (onchain read; excludes fees and slippage you set)",
  };
}
