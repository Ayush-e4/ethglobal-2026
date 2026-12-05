import { agentRegistry, ERC8004 } from "@app/erc8004";
import type { Address, Hex } from "viem";
import { toCoinType } from "viem/ens";
import {
  ACCOUNTS_CHAINS_KEY,
  accountsKey,
  encodeAccounts,
  encodeChains,
  encodeProof,
  proofKey,
} from "./accounts-codec";
import { interopAddress, registrationKey } from "./erc7930";
import { HEDERA_CHAIN_ID, PAYMENT_KEY, paymentPreference } from "./payment";

/** Where our own text keys live (ENS convention: reverse-DNS for keys that aren't standard). */
export const SHIKIGAMI_KEYS = {
  skill: "com.shikigami.skill",
  hedera: "com.shikigami.hedera-account",
  card: "com.shikigami.agent-card",
  fee: "com.shikigami.fee",
  // The fingerprint of the agent's public sealing key (@app/seal): `sha256:<hex>`. Buyers seal a
  // job to the key in the agent's card or listing only if it hashes to this (docs/sealed-jobs.md).
  seal: "com.shikigami.seal-key",
} as const;

/** What the market and the agent's own identity say about it: everything a record is made of. */
export interface AgentProfile {
  name: string; // its ENS name
  displayName: string;
  description: string;
  skill: string;
  title?: string;
  kind: "booking" | "lookup";
  feeUsdc: string; // e.g. "0.02"
  address: Address; // the key that signs its listing, quotes and deliveries (= its ERC-8004 owner)
  hederaAccount?: string;
  endpoint: string; // its own API (x402)
  pageUrl: string; // its page on the market
  mcpUrl?: string; // the market's MCP connector, where Claude can look it up by name
  agentId?: string; // its ERC-8004 id on Hedera
  usdcTokenId: string; // the HTS token it is paid in
  sealFingerprint?: string; // its sealing key's fingerprint (from its signed listing)
}

/** The agent-context record: one place that says what it is and every way to reach it. */
export function agentContext(p: AgentProfile): string {
  const lines = [
    `# ${p.displayName}`,
    "",
    p.description,
    "",
    `- Skill: ${p.skill}${p.title ? ` (${p.title})` : ""}`,
    `- Fee: ${p.feeUsdc} USDC ${p.kind === "lookup" ? "per lookup" : "per job, held in escrow until it is done"}`,
    `- Hire it: ${p.pageUrl}${p.mcpUrl ? ` or over MCP (${p.mcpUrl}): find_agents / agent_profile with this name` : ""}`,
    `- API (x402): ${p.endpoint}`,
  ];
  if (p.agentId)
    lines.push(
      `- ERC-8004 identity: agent #${p.agentId} in ${agentRegistry} (verified by the agent-registration record on this name)`,
    );
  lines.push(
    `- Operates: ${p.address} (EVM, also its Hedera account${p.hederaAccount ? ` ${p.hederaAccount}` : ""}), with its signed consent (accounts[${HEDERA_CHAIN_ID}])`,
    "- Prefers to be paid in: USDC on Hedera (payment-preference)",
  );
  return lines.join("\n");
}

/** The text records (ENSIP-5, with ENSIP-26 and ENSIP-25's keys) for one agent. */
export function textRecords(p: AgentProfile): Record<string, string> {
  const t: Record<string, string> = {
    description: p.description.slice(0, 280),
    url: p.pageUrl,
    "agent-context": agentContext(p),
    "agent-endpoint[web]": p.pageUrl,
    "agent-endpoint[x402]": p.endpoint,
    [SHIKIGAMI_KEYS.skill]: p.skill,
    [SHIKIGAMI_KEYS.fee]: `${p.feeUsdc} USDC${p.kind === "lookup" ? " per lookup" : ""}`,
    [SHIKIGAMI_KEYS.card]: `${p.endpoint.replace(/\/$/, "")}/.well-known/agent-card.json`,
  };
  if (p.mcpUrl) t["agent-endpoint[mcp]"] = p.mcpUrl;
  if (p.sealFingerprint) t[SHIKIGAMI_KEYS.seal] = p.sealFingerprint;
  if (p.hederaAccount) t[SHIKIGAMI_KEYS.hedera] = p.hederaAccount;
  if (p.agentId)
    // ENSIP-25: the owner of this name says it is entry `agentId` of the ERC-8004 registry.
    t[registrationKey(interopAddress(ERC8004.chainId, ERC8004.identity), p.agentId)] = "1";
  return t;
}

/** The key under which the agent's EVM address is the name's address on Hedera (ENSIP-9/11). */
export const hederaCoinType = () => BigInt(toCoinType(HEDERA_CHAIN_ID));

/**
 * The data records (ENSIP-24): the accounts it operates with the signed consent of each
 * (ENSIP-28), and what it prefers to be paid in (ENSIP-31).
 */
export function dataRecords(
  p: AgentProfile,
  consent: { expiresAt: bigint; signature: Hex } | null,
): Record<string, Hex> {
  const d: Record<string, Hex> = {
    [PAYMENT_KEY]: paymentPreference(p.usdcTokenId),
  };
  if (consent) {
    d[accountsKey(HEDERA_CHAIN_ID)] = encodeAccounts([p.address]);
    d[proofKey(HEDERA_CHAIN_ID, p.address)] = encodeProof(consent.expiresAt, consent.signature);
    d[ACCOUNTS_CHAINS_KEY] = encodeChains([HEDERA_CHAIN_ID]);
  }
  return d;
}

/**
 * The records the agent's own key may change itself (Enhanced Access Control): what it says
 * about what it does now and how to reach it. The identity records (registration, accounts,
 * payment) stay with the fleet's owner.
 */
export const SELF_EDITABLE_TEXT_KEYS = [
  "description",
  "agent-context",
  "agent-endpoint[web]",
  "agent-endpoint[x402]",
  "agent-endpoint[mcp]",
  SHIKIGAMI_KEYS.fee,
] as const;
