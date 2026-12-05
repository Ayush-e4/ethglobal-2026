import { fingerprint } from "@app/seal";
import type { MarketAgent } from "../concierge/market";

/**
 * Whether the buyer may seal a job to this agent, and to which key (docs/sealed-jobs.md):
 *   verified    its ENS name is proven to be this agent AND commits to this exact key
 *   unverified  sealed to the key in its signed listing, but ENS does not confirm it (no name, no
 *               record, the name is not proven, or ENS could not be asked): shown as such
 *   mismatch    its ENS record names another key: nothing is sent, nothing is paid
 *   none        it publishes no key: the plain path, as before
 */
export type SealStatus = "verified" | "unverified" | "mismatch" | "none";
export interface SealKey {
  status: SealStatus;
  key?: string; // the public sealing key to use (never set for mismatch or none)
}

/** Resolves the key to use for an agent. */
export type SealKeys = (agent: MarketAgent) => Promise<SealKey>;

/** Without ENS: the listing's key, unconfirmed. */
export const listingSealKey: SealKeys = async (a) =>
  a.sealKey ? { status: "unverified", key: a.sealKey } : { status: "none" };

/** What an ENS record says about a key, as the verifier reports it (see @app/ens sealKeyCheck). */
export type EnsSeal = "match" | "mismatch" | "unset" | "unreachable";

export function decideSealKey(
  a: Pick<MarketAgent, "sealKey">,
  nameVerified: boolean,
  ens: EnsSeal,
): SealKey {
  if (!a.sealKey) return { status: "none" };
  if (ens === "mismatch") return { status: "mismatch" };
  return { status: ens === "match" && nameVerified ? "verified" : "unverified", key: a.sealKey };
}

export { fingerprint };
