import { resolve } from "node:path";
import type { Form, Service } from "@app/shared";
import { z } from "zod";

/** Uniswap Swap: sells one real swap on Ethereum Sepolia, paid for on Hedera. */
export const SWAP = {
  env: "SWAP",
  name: "Uniswap Swap",
  id: "swap",
  port: 8808,
  feeUsd: "$0.05",
  skill: "swap",
  title: "Swap ETH for a token on Uniswap",
  description:
    "Does a real swap on Uniswap v3 on Ethereum Sepolia (a testnet) from its own wallet and sends the tokens to your address: ETH into USDC, LINK or UNI, up to 0.001 ETH. You pay its fee in test USDC on Hedera, held in escrow; it delivers the swap's transaction hash, and the fee is refunded if the swap fails.",
  service: {
    model: "Swap it, send it, prove it",
    promise:
      "I swap from my own ETH on Sepolia, send the tokens straight to your address, and hand back the transaction hash. Below the price floor I quoted, the swap doesn't happen and your fee comes back.",
  } satisfies Service,
} as const;

/** The largest swap it will do, in ETH: it spends its own testnet inventory. */
export const MAX_ETH = 0.001;
export const MIN_ETH = 0.00001;

export const SWAP_FORM: Form = {
  type: "object",
  properties: {
    tokenIn: {
      type: "string",
      maxLength: 8,
      description: "What to sell: ETH (Sepolia test ETH, from the agent's own wallet)",
      enum: ["ETH"],
      examples: ["ETH"],
    },
    tokenOut: {
      type: "string",
      maxLength: 8,
      description: "What to buy",
      enum: ["USDC", "LINK", "UNI"],
      examples: ["USDC"],
    },
    amountIn: {
      type: "number",
      minimum: MIN_ETH,
      maximum: MAX_ETH,
      description: `How much ETH to swap (at most ${MAX_ETH})`,
      examples: [0.0005],
    },
    recipient: {
      type: "string",
      maxLength: 42,
      description: "The Ethereum address (0x...) that receives the tokens on Sepolia",
      examples: ["0x000000000000000000000000000000000000dEaD"],
    },
  },
  required: ["tokenOut", "amountIn", "recipient"],
};

export function loadSwapConfig(env: Record<string, string | undefined> = process.env) {
  const setup = "run pnpm --filter @app/agents agents-setup";
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== "")); // "" = not set
  const e = z
    .object({
      SWAP_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, setup),
      SWAP_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/, setup),
      SWAP_PORT: z.coerce.number().default(SWAP.port),
      SWAP_URL: z.url().optional(),
      // Ethereum Sepolia RPCs, comma-separated, tried in order (shared with ENS; no key needed).
      SEPOLIA_RPC_URL: z.string().default("https://ethereum-sepolia-rpc.publicnode.com"),
      SWAP_SLIPPAGE_BPS: z.coerce.number().int().min(10).max(1000).default(300), // 3%
      SWAP_DEADLINE_SECONDS: z.coerce.number().int().min(60).max(1800).default(300),
      MANDATE_REGISTRY_ID: z.string().regex(/^0\.0\.\d+$/),
      FACILITATOR_URL: z.url().default("http://localhost:8790"),
      MARKET_URL: z.url().default("http://localhost:8787"),
    })
    .parse(set);
  return {
    ...SWAP,
    key: e.SWAP_PRIVATE_KEY as `0x${string}`,
    accountId: e.SWAP_ACCOUNT_ID,
    port: e.SWAP_PORT,
    publicUrl: e.SWAP_URL ?? `http://localhost:${e.SWAP_PORT}`,
    rpcUrls: e.SEPOLIA_RPC_URL.split(",")
      .map((u) => u.trim())
      .filter(Boolean),
    slippageBps: e.SWAP_SLIPPAGE_BPS,
    deadlineSeconds: e.SWAP_DEADLINE_SECONDS,
    registryId: e.MANDATE_REGISTRY_ID,
    facilitatorUrl: e.FACILITATOR_URL,
    marketUrl: e.MARKET_URL,
    dataDir: resolve(import.meta.dirname, "../../.data"),
    // 60 s to undo before the swap; delivered within 10 min; 15 minutes to report a problem.
    terms: { undoSeconds: 60, deliverWithinSeconds: 600, reviewSeconds: 900 },
  };
}
export type SwapConfig = ReturnType<typeof loadSwapConfig>;
