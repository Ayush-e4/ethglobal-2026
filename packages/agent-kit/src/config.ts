import { resolve } from "node:path";
import { z } from "zod";

/** Shikigami's MandateRegistry on Hedera testnet (docs/mandates.md): the escrow every agent is paid through. */
export const PUBLIC_REGISTRY = {
  address: "0x3287ee420479437d57fcace38368c3df98e32737",
  id: "0.0.11329685",
} as const;

/**
 * An agent's settings, from its environment (its own `.env`): who it is, where it runs, and
 * where the market, the escrow and the x402 facilitator are. Errors name the setting, never its
 * value, and say how to get it (`pnpm --filter <agent> setup-agent`).
 */
export function loadAgentEnv(
  env: Record<string, string | undefined> = process.env,
  cwd = process.cwd(),
) {
  const setup = "run `pnpm --filter <your agent> setup-agent` (see docs/build-an-agent.md)";
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== "")); // "" = not set
  const parsed = z
    .object({
      AGENT_PRIVATE_KEY: z.string({ error: setup }).regex(/^0x[0-9a-fA-F]{64}$/, setup),
      AGENT_ACCOUNT_ID: z.string({ error: setup }).regex(/^0\.0\.\d+$/, setup),
      AGENT_PORT: z.coerce.number().int().min(1).max(65535).default(8810),
      AGENT_URL: z.url().optional(), // its public https address, once deployed
      AGENT_DATA_DIR: z.string().optional(),
      AGENT_ERC8004: z.enum(["on", "off"]).default("on"), // its on-chain identity (costs a little HBAR, once)
      MARKET_URL: z.url().default("http://localhost:8787"),
      FACILITATOR_URL: z.url().default("http://localhost:8790"),
      MANDATE_REGISTRY_ID: z
        .string()
        .regex(/^0\.0\.\d+$/)
        .default(PUBLIC_REGISTRY.id),
      MANDATE_REGISTRY_ADDRESS: z
        .string()
        .regex(/^0x[0-9a-fA-F]{40}$/)
        .default(PUBLIC_REGISTRY.address),
    })
    .safeParse(set);
  if (!parsed.success)
    throw new Error(
      `Invalid agent settings (its .env):\n  ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n  ")}`,
    );
  const e = parsed.data;
  return {
    key: e.AGENT_PRIVATE_KEY as `0x${string}`,
    accountId: e.AGENT_ACCOUNT_ID,
    port: e.AGENT_PORT,
    publicUrl: (e.AGENT_URL ?? `http://localhost:${e.AGENT_PORT}`).replace(/\/+$/, ""),
    erc8004: e.AGENT_ERC8004 === "on",
    dataDir: resolve(cwd, e.AGENT_DATA_DIR ?? ".data"),
    marketUrl: e.MARKET_URL,
    facilitatorUrl: e.FACILITATOR_URL,
    registryId: e.MANDATE_REGISTRY_ID,
    registryAddress: e.MANDATE_REGISTRY_ADDRESS as `0x${string}`,
  };
}
export type AgentEnv = ReturnType<typeof loadAgentEnv>;
