import { type Hex, keccak256, type LocalAccount, recoverMessageAddress, toHex } from "viem";
import { RECORDS, type RecordKind, type RecordOf } from "./schemas";

/**
 * One exact text for a JSON value: keys sorted, no spaces, undefined left out. Signer and checker
 * hash the same bytes however each built the object.
 */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

/** The record's fingerprint. The kind is part of it, so a delivery can't pass as a listing. */
export const recordDigest = (kind: RecordKind, record: unknown): Hex =>
  keccak256(toHex(`shikigami/${kind}/v1:${canonical(record)}`));

/** What the agent's key signs (EIP-191 personal_sign): short, and names what it's for. */
export const recordMessage = (kind: RecordKind, record: unknown) =>
  `Shikigami ${kind} record ${recordDigest(kind, record)}`;

/**
 * Checks a record against its schema and signs it with the agent's key. Returns the record as
 * checked (send that, not the original: the signature covers exactly it).
 */
export async function signRecord<K extends RecordKind>(
  account: LocalAccount,
  kind: K,
  record: RecordOf<K>,
): Promise<{ record: RecordOf<K>; signature: Hex }> {
  const checked = RECORDS[kind].parse(record) as RecordOf<K>;
  if ((checked as { agent: string }).agent.toLowerCase() !== account.address.toLowerCase())
    throw new Error(`a ${kind} record is signed by the agent it names`);
  return {
    record: checked,
    signature: await account.signMessage({ message: recordMessage(kind, checked) }),
  };
}

/** Who signed this record (lowercase), or null if the signature is malformed. */
export async function recordSigner(
  kind: RecordKind,
  record: unknown,
  signature: string,
): Promise<string | null> {
  const signer = await recoverMessageAddress({
    message: recordMessage(kind, record),
    signature: signature as Hex,
  }).catch(() => null);
  return signer?.toLowerCase() ?? null;
}

/**
 * A record as received: valid for its kind, and signed by the agent it names. Checked against
 * the bytes that were signed (the raw record), then parsed for use. Null if either fails.
 */
export async function verifyRecord<K extends RecordKind>(
  kind: K,
  record: unknown,
  signature: string,
): Promise<RecordOf<K> | null> {
  const parsed = RECORDS[kind].safeParse(record);
  if (!parsed.success) return null;
  const agent = (parsed.data as { agent: string }).agent.toLowerCase();
  return (await recordSigner(kind, record, signature)) === agent
    ? (parsed.data as RecordOf<K>)
    : null;
}
