import { createHash } from "node:crypto";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Base58 (Bitcoin alphabet), as HCS-14 encodes the hash. */
export function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

/**
 * HCS-14 universal agent id (UAID), the "aid" form: `uaid:aid:<base58 SHA-384 of the agent's
 * canonical data>;uid=0;registry=…;proto=…;nativeId=…;domain=…` (hol.org/docs/standards/hcs-14).
 * Hashed: registry, name, version, protocol, nativeId, skills (numeric taxonomy codes, sorted),
 * trimmed, registry and protocol lowercased, keys sorted. The same inputs always give the same id.
 */
export function agentUaid(d: {
  registry: string; // the namespace: "shikigami"
  name: string;
  version: string;
  protocol: string; // "a2a"
  nativeId: string; // the agent's own id there: "hedera:testnet:0.0.11743292"
  skills?: number[];
  domain?: string;
}): string {
  const canonical = JSON.stringify({
    name: d.name.trim(),
    nativeId: d.nativeId.trim(),
    protocol: d.protocol.trim().toLowerCase(),
    registry: d.registry.trim().toLowerCase(),
    skills: [...(d.skills ?? [])].sort((a, b) => a - b),
    version: d.version.trim(),
  });
  const id = base58(createHash("sha384").update(canonical, "utf8").digest());
  const params = [
    ["uid", "0"],
    ["registry", d.registry.trim().toLowerCase()],
    ["proto", d.protocol.trim().toLowerCase()],
    ["nativeId", d.nativeId.trim()],
    ...(d.domain ? [["domain", d.domain]] : []),
  ];
  return `uaid:aid:${id};${params.map(([k, v]) => `${k}=${v}`).join(";")}`;
}
