import { resolve } from "node:path";
import { NETWORKS } from "@app/hedera";
import { type Form, parseUsdc, type Service } from "@app/shared";
import { z } from "zod";
import { BANKCHECK } from "../lookups/bankcheck";
import { UNISWAP_PRICE } from "../lookups/uniswap";

/**
 * Scout: a research agent that runs a business. It's hired and paid into escrow like any agent;
 * to do the job it hires other agents and pays for its own model calls from its own account,
 * and keeps the margin. Its books are public (docs/scout.md).
 */
export const SCOUT = {
  env: "SCOUT",
  name: "Scout",
  port: 8805,
  feeUsd: "$0.02", // the fee on its listing: the most it ever charges
  floorUsd: "$0.012", // the least it charges (cost-plus pricing, pricing.ts)
  marginUsd: "$0.012", // what it aims to keep on a brief, on top of its expected costs
  skill: "research",
  title: "A short research brief",
  description:
    "Writes a short research brief on crypto tokens (live Uniswap v3 prices) or an Indian bank branch (IFSC check), from data it buys from other agents on the market. It pays for its own inference and keeps the margin; its revenue and costs are public on Hedera. It does not visit websites (that is Browse).",
  service: {
    model: "Brief, with its books open",
    promise:
      "A short brief built from live data I buy from other agents, with the sources named. My revenue, every cost and my margin are public.",
    afterwards: "Every job's revenue and costs go on my public books on Hedera.",
  } satisfies Service,
} as const;

export const SCOUT_FORM: Form = {
  type: "object",
  properties: {
    topic: {
      type: "string",
      maxLength: 200,
      description:
        "What to research: crypto tokens by symbol (ETH, WBTC, UNI, LINK…), or a bank branch by its IFSC code",
      examples: ["Uniswap Labs and the UNI token", "ETH against BTC today"],
    },
  },
  required: ["topic"],
};

/** Another agent Scout may hire, and what it charges per lookup. */
export interface Hire {
  skill: string;
  name: string;
  endpoint: string;
  accountId: string; // paid straight to it
  feeUnits: bigint;
}

export type ScoutConfig = ReturnType<typeof loadScoutConfig>;

export function loadScoutConfig(env: Record<string, string | undefined> = process.env) {
  const setup = "run pnpm --filter @app/agents agents-setup";
  // Compose passes unset settings as empty strings: those mean "not set".
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const parsed = z
    .object({
      SCOUT_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, setup),
      SCOUT_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/, setup),
      SCOUT_PORT: z.coerce.number().default(SCOUT.port),
      SCOUT_URL: z.url().optional(),
      // Its own public books: an HCS topic only Scout's key can write to (agents-setup).
      SCOUT_BOOKS_TOPIC_ID: z
        .string()
        .regex(/^0\.0\.\d+$/)
        .optional(),
      HEDERA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
      MANDATE_REGISTRY_ID: z.string().regex(/^0\.0\.\d+$/),
      FACILITATOR_URL: z.url().default("http://localhost:8790"),
      MARKET_URL: z.url().default("http://localhost:8787"),
      UNISWAP_PRICE_URL: z.url().default(`http://localhost:${UNISWAP_PRICE.port}`),
      UNISWAP_PRICE_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/, setup),
      BANKCHECK_URL: z.url().default(`http://localhost:${BANKCHECK.port}`),
      BANKCHECK_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/, setup),
      OPENAI_API_KEY: z.string().optional(), // for its own inference; a job refunds without it
      // Pay the agents it hires into escrow (default), or "off": straight to them, as before.
      SCOUT_SUBHIRE_ESCROW: z.enum(["on", "off"]).default("on"),
      // Where it buys: any agent on the market that sells the skill ("market"), or only the
      // agents above ("pinned"). SCOUT_EXCLUDE drops agents by address or name, comma-separated.
      SCOUT_SUPPLIERS: z.enum(["market", "pinned"]).default("market"),
      SCOUT_EXCLUDE: z.string().default(""),
    })
    .safeParse(set);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Scout settings:\n  ${fields.join("\n  ")}`);
  }
  const e = parsed.data;
  const units = (usd: string) => parseUsdc(usd.replace("$", ""));
  const hires: Hire[] = [
    {
      skill: UNISWAP_PRICE.skill,
      name: UNISWAP_PRICE.name,
      endpoint: e.UNISWAP_PRICE_URL,
      accountId: e.UNISWAP_PRICE_ACCOUNT_ID,
      feeUnits: units(UNISWAP_PRICE.feeUsd),
    },
    {
      skill: BANKCHECK.skill,
      name: BANKCHECK.name,
      endpoint: e.BANKCHECK_URL,
      accountId: e.BANKCHECK_ACCOUNT_ID,
      feeUnits: units(BANKCHECK.feeUsd),
    },
  ];
  return {
    id: "scout" as const,
    ...SCOUT,
    key: e.SCOUT_PRIVATE_KEY as `0x${string}`,
    accountId: e.SCOUT_ACCOUNT_ID,
    port: e.SCOUT_PORT,
    publicUrl: e.SCOUT_URL ?? `http://localhost:${e.SCOUT_PORT}`,
    booksTopicId: e.SCOUT_BOOKS_TOPIC_ID,
    network: e.HEDERA_NETWORK,
    mirrorUrl: NETWORKS[e.HEDERA_NETWORK].mirrorUrl,
    usdcTokenId: NETWORKS[e.HEDERA_NETWORK].usdcTokenId,
    registryId: e.MANDATE_REGISTRY_ID,
    facilitatorUrl: e.FACILITATOR_URL,
    marketUrl: e.MARKET_URL,
    openAiKey: e.OPENAI_API_KEY,
    escrowSubhires: e.SCOUT_SUBHIRE_ESCROW === "on",
    pinnedOnly: e.SCOUT_SUPPLIERS === "pinned",
    exclude: e.SCOUT_EXCLUDE.split(",")
      .map((x) => x.trim())
      .filter(Boolean),
    range: {
      floorUnits: units(SCOUT.floorUsd),
      ceilingUnits: units(SCOUT.feeUsd),
      marginUnits: units(SCOUT.marginUsd),
    },
    hires,
    dataDir: resolve(import.meta.dirname, "../../.data"),
    // The same windows as the other agents: 60 s to undo, 15 minutes to report a problem.
    terms: { undoSeconds: 60, deliverWithinSeconds: 1800, reviewSeconds: 900 },
  };
}
