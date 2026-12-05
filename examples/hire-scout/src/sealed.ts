import { fingerprint, generateKeypair, type SealKeypair } from "@app/seal";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { DEFAULTS } from "./defaults";
import type { Card } from "./discover";

/** What an agent's card says about sealing jobs to it (the sealed-jobs extension), if anything. */
export interface SealInfo {
  address: string; // the agent's address: part of what every envelope is bound to
  key: string; // its public sealing key
  fingerprint: string;
  ens?: string;
}

export function sealFromCard(card: Card): SealInfo | null {
  const p = card.capabilities?.extensions?.find((e) => e.uri.endsWith("/docs/sealed-jobs"))?.params;
  if (!p || typeof p.key !== "string" || typeof p.address !== "string") return null;
  // Never trust the card's own fingerprint: it is recomputed from the key.
  return {
    address: p.address,
    key: p.key,
    fingerprint: fingerprint(p.key),
    ens: typeof p.ens === "string" ? p.ens : undefined,
  };
}

/**
 * Does the agent's ENS name commit to this key? "verified": its com.shikigami.seal-key record is
 * the key's fingerprint. "refused": the record names another key. "unconfirmed": no name, no
 * record, or ENS could not be asked (the key is then only the card's word).
 */
export async function checkSealKey(
  s: SealInfo,
  rpc = DEFAULTS.sepoliaRpc,
): Promise<"verified" | "unconfirmed" | "refused"> {
  if (!s.ens) return "unconfirmed";
  const client = createPublicClient({ chain: sepolia, transport: http(rpc) });
  const rec = await client
    .getEnsText({ name: s.ens, key: "com.shikigami.seal-key" })
    .catch(() => null);
  if (!rec) return "unconfirmed";
  return rec.trim().toLowerCase() === s.fingerprint ? "verified" : "refused";
}

/** One reply key for the whole hire: the quote's offers and the job's result come back sealed to it. */
export const newReplyKey = (): SealKeypair => generateKeypair();
