import type { Address } from "viem";

/**
 * Everything here is public, on Hedera testnet: nothing needs our .env. Each can be overridden
 * with the environment variable named beside it (for your own deployment).
 */
const env = process.env;

export const DEFAULTS = {
  /** Scout's public base URL (SCOUT_URL). Its agent card is at /.well-known/agent-card.json. */
  scoutUrl: env.SCOUT_URL ?? "https://heyshikigami.duckdns.org/a/scout",
  /** Scout's ENS name, on Sepolia (SCOUT_ENS): its `agent-endpoint[x402]` record is its URL. */
  scoutEns: env.SCOUT_ENS ?? "scout.shikigami.eth",
  /** The MandateRegistry (escrow + spending limits) contract: MANDATE_REGISTRY_ADDRESS / _ID. */
  registryAddress: (env.MANDATE_REGISTRY_ADDRESS ??
    "0x3287ee420479437d57fcace38368c3df98e32737") as Address,
  registryId: env.MANDATE_REGISTRY_ID ?? "0.0.11329685",
  /** Test USDC on Hedera testnet (HTS 0.0.429274), from https://faucet.circle.com. */
  usdcTokenId: env.USDC_TOKEN_ID ?? "0.0.429274",
  mirrorUrl: env.MIRROR_URL ?? "https://testnet.mirrornode.hedera.com",
  sepoliaRpc: env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com",
  hashscan: "https://hashscan.io/testnet",
};

/** The spending limit the script creates for itself: small, short, and only to Scout. */
export const LIMIT = {
  budgetUnits: BigInt(100_000), // 0.10 USDC
  perPaymentUnits: BigInt(50_000), // 0.05 USDC
  days: 2,
};
