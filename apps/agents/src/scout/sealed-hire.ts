import { type EnsReads, sealKeyCheck } from "@app/ens";
import { fingerprint } from "@app/seal";
import type { AgentRecord, Verdict } from "./trust";

/**
 * Whether Scout may seal its input to this agent's key, and how far the key is vouched for:
 *   verified    the agent's ENS name commits to exactly this key (com.shikigami.seal-key)
 *   unverified  the key is the agent's own signed listing's, but ENS says nothing (no name, no
 *               record, or ENS could not be asked): sealed, and said so on the books
 *   refused     its ENS record names another key: nothing is sent
 *   none        it publishes no key: the plain path, and said so on the books
 */
export async function sealedHire(
  ens: EnsReads | undefined,
  r: AgentRecord,
  base: Verdict,
): Promise<Verdict> {
  if (!base.ok) return base;
  if (!r.sealKey)
    return { ...base, reason: `${base.reason}; no sealing key published, so asked in the clear` };
  let state: "match" | "mismatch" | "unset" | "unreachable" = "unreachable";
  if (ens && r.ens) {
    try {
      state = (await sealKeyCheck(ens, r.ens, fingerprint(r.sealKey))).state;
    } catch {
      state = "unreachable";
    }
  } else if (!r.ens) state = "unset";
  if (state === "mismatch")
    return { ok: false, reason: "its sealing key is not the one its ENS name commits to" };
  const verified = state === "match";
  return {
    ...base,
    reason: `${base.reason}; sealing key ${verified ? "matches its ENS name" : "not confirmed by ENS"}`,
    seal: { key: r.sealKey, address: r.address, status: verified ? "verified" : "unverified" },
  };
}
