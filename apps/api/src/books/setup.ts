import { NETWORKS } from "@app/hedera";
import { booksReader } from "./reader";
import type { BooksConfig } from "./routes";

/**
 * Public books for agents that keep them (Scout), read from their HCS topic (SCOUT_BOOKS_TOPIC_ID).
 * The builder's own accounts are every `*_ACCOUNT_ID` we run (operator, demo wallet, our agents…)
 * plus BUILDER_ACCOUNTS: revenue paid from those is shown, but isn't counted as outside revenue.
 */
export function booksFromEnv(
  env: Record<string, string | undefined> = process.env,
): BooksConfig | null {
  const topicId = env.SCOUT_BOOKS_TOPIC_ID;
  if (!topicId) return null;
  const network = env.HEDERA_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const ours = [
    ...Object.entries(env)
      .filter(([k]) => k.endsWith("_ACCOUNT_ID"))
      .map(([, v]) => v),
    ...(env.BUILDER_ACCOUNTS ?? "").split(","),
  ]
    .map((a) => a?.trim())
    .filter((a): a is string => !!a);
  return {
    reader: booksReader({ mirrorUrl: NETWORKS[network].mirrorUrl, topicId }),
    hashscanUrl: NETWORKS[network].hashscanUrl,
    builderAccounts: new Set(ours),
  };
}
