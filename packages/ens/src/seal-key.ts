import { SHIKIGAMI_KEYS } from "./profile";
import type { EnsReads } from "./reader";
import type { Check } from "./verify";

/**
 * Does the sealing key the buyer is about to use match the one the agent's ENS name commits to?
 * The name's `com.shikigami.seal-key` text record holds the key's fingerprint (`sha256:<hex>`,
 * @app/seal), so the 1.6 KB key itself stays in the agent's card and listing.
 *   ok true   the record equals the key's fingerprint: the owner of the name vouches for this key
 *   ok false  the record is there and names another key: do not seal to it
 *   ok null   not decided: ENS could not be asked
 * `unset` is a check that is not required: a name with no record just means the key is unverified.
 */
export async function sealKeyCheck(
  ens: EnsReads,
  name: string,
  fingerprint: string,
): Promise<Check & { state: "match" | "mismatch" | "unset" | "unreachable" }> {
  const recorded = await ens.text(name, SHIKIGAMI_KEYS.seal).then(
    (v) => ({ v }),
    () => null,
  );
  if (recorded === null)
    return {
      id: "seal",
      ok: null,
      required: false,
      state: "unreachable",
      note: "ENS could not be asked for its sealing key",
    };
  if (!recorded.v)
    return {
      id: "seal",
      ok: false,
      required: false,
      state: "unset",
      note: "the name has no sealing-key record: its key is not confirmed by ENS",
    };
  const same = recorded.v.trim().toLowerCase() === fingerprint.toLowerCase();
  return {
    id: "seal",
    ok: same,
    required: false,
    state: same ? "match" : "mismatch",
    note: same
      ? "the name's sealing-key record matches the key the agent publishes"
      : "the name's sealing-key record is a different key from the one the agent publishes",
  };
}
