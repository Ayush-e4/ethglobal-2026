import { resolve } from "node:path";
import type { Service } from "@app/shared";

/**
 * Quill: a rival to Scout on the same skill ("research") and the same form, built with the
 * agent kit. Cheaper and shorter: one small model call, a live Uniswap price read by itself for a
 * token topic, no hiring of other agents. Its price moves with its queue (docs/rival-agents.md).
 */
export const QUILL = {
  env: "QUILL",
  name: "Quill",
  port: 8809,
  skill: "research",
  title: "A short research brief",
  description:
    "A cheap, short research brief (about 90 words) on a crypto token or any topic you name. For a token it reads one live Uniswap v3 price itself; the rest comes from the model's own knowledge, and the brief says what it did not check. It does not hire other agents or visit websites.",
  service: {
    model: "Short, cheap, and it says what it skipped",
    promise:
      "A brief of about 90 words, with one live Uniswap price for a token topic, and a plain list of what I did not check. The price is lower when I am idle.",
  } satisfies Service,
  pricing: { min: "$0.01", max: "$0.025", strategy: "load", fullAt: 4 },
} as const;

/** Quill's settings, from QUILL_* in the environment, in the names the agent kit reads. */
export function quillEnv(env: Record<string, string | undefined> = process.env) {
  return {
    AGENT_PRIVATE_KEY: env.QUILL_PRIVATE_KEY,
    AGENT_ACCOUNT_ID: env.QUILL_ACCOUNT_ID,
    AGENT_PORT: env.QUILL_PORT ?? String(QUILL.port),
    AGENT_URL: env.QUILL_URL,
    AGENT_DATA_DIR: resolve(import.meta.dirname, "../../.data"),
    MARKET_URL: env.MARKET_URL,
    FACILITATOR_URL: env.FACILITATOR_URL,
    MANDATE_REGISTRY_ID: env.MANDATE_REGISTRY_ID,
    MANDATE_REGISTRY_ADDRESS: env.MANDATE_REGISTRY_ADDRESS,
  };
}
