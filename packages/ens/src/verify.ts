import { ERC8004 } from "@app/erc8004";
import { type Address, type Hex, isAddressEqual } from "viem";
import { accountsKey, decodeAccounts, decodeProof, proofKey } from "./accounts-codec";
import { consentValid } from "./consent";
import { interopAddress, registrationKey } from "./erc7930";
import { cleanName } from "./names";
import { HEDERA_CHAIN_ID, PAYMENT_KEY, parsePaymentPreference } from "./payment";
import type { EnsReads } from "./reader";
import { sealKeyCheck } from "./seal-key";

/** The ERC-8004 registry, as far as the verifier reads it. */
export interface RegistryReads {
  ownerOf(agentId: bigint): Promise<Address>;
}

export type CheckId = "name" | "key" | "registration" | "owner" | "consent" | "payment" | "seal";
export interface Check {
  id: CheckId;
  /** true: passed. false: contradicted. null: couldn't be checked (a lookup failed). */
  ok: boolean | null;
  required: boolean;
  note: string;
}

/**
 * The outcome of checking that a claimed ENS name really is this agent:
 * verified: every required link holds;
 * mismatch: a required link is missing or points somewhere else (don't hire);
 * unreachable: ENS or the registry couldn't be asked, so nothing is proven either way.
 */
export interface Verification {
  status: "verified" | "mismatch" | "unreachable";
  name: string;
  signer: Address;
  agentId: string | null;
  checks: Check[];
  reason: string | null;
}

export interface VerifyInput {
  name: string; // the name the agent claims (in its signed listing)
  signer: Address; // the key that signed that listing: the one that will sign quotes and deliveries
  agentId?: bigint | null; // its ERC-8004 id (from its card); without one the name can't be verified
  /** The chain the name's records are on (default Sepolia): ENSIP-28 binds consent to it. */
  recordsChainId?: number;
  now?: number; // unix seconds
  /** The fingerprint of the sealing key the buyer will use: checked against the name's record. */
  sealFingerprint?: string;
}

const attempt = async <T>(f: () => Promise<T>): Promise<{ v: T } | null> => {
  try {
    return { v: await f() };
  } catch {
    return null;
  }
};

/**
 * ENSIP-25, from the name to the key. A name is trusted as an agent's identity only if:
 *  1. the name's Hedera address record is the agent's signing key (name → key);
 *  2. the name carries the agent-registration record for the agent's ERC-8004 entry
 *     (name → registry entry): the name owner's attestation;
 *  3. the registry says that entry is owned by that same key (registry entry → key).
 * It also reports, without requiring them, the key's signed consent to be listed by the name
 * (ENSIP-28) and whether the name says it is paid in USDC on Hedera (ENSIP-31).
 * Throws nothing: a lookup that fails marks its check null and the result "unreachable".
 */
export async function verifyAgentName(
  d: { ens: EnsReads; registry: RegistryReads },
  input: VerifyInput,
): Promise<Verification> {
  const recordsChainId = input.recordsChainId ?? 11155111;
  const name = cleanName(input.name);
  const base = {
    name: name ?? input.name,
    signer: input.signer,
    agentId: input.agentId == null ? null : input.agentId.toString(),
  };
  if (!name)
    return {
      ...base,
      status: "mismatch",
      reason: "that isn't a valid ENS name",
      checks: [{ id: "name", ok: false, required: true, note: "not a valid ENS name" }],
    };
  const checks: Check[] = [{ id: "name", ok: true, required: true, note: name }];

  const key = await attempt(() => d.ens.addr(name, HEDERA_CHAIN_ID));
  checks.push(
    key === null
      ? { id: "key", ok: null, required: true, note: "ENS could not be asked" }
      : {
          id: "key",
          ok: !!key.v && isAddressEqual(key.v, input.signer),
          required: true,
          note: !key.v
            ? "the name has no Hedera address"
            : isAddressEqual(key.v, input.signer)
              ? "its Hedera address is the agent's signing key"
              : `its Hedera address is ${key.v}, not the agent's key`,
        },
  );

  if (input.agentId == null) {
    checks.push(
      {
        id: "registration",
        ok: false,
        required: true,
        note: "the agent has no ERC-8004 identity to check the name against",
      },
      { id: "owner", ok: false, required: true, note: "no ERC-8004 identity" },
    );
  } else {
    const registry = interopAddress(ERC8004.chainId, ERC8004.identity);
    const [reg, owner] = await Promise.all([
      attempt(() => d.ens.text(name, registrationKey(registry, input.agentId as bigint))),
      attempt(() => d.registry.ownerOf(input.agentId as bigint)),
    ]);
    checks.push(
      reg === null
        ? { id: "registration", ok: null, required: true, note: "ENS could not be asked" }
        : {
            id: "registration",
            ok: !!reg.v,
            required: true,
            note: reg.v
              ? `the name attests it is ERC-8004 agent #${input.agentId}`
              : `the name has no agent-registration record for agent #${input.agentId}`,
          },
      owner === null
        ? { id: "owner", ok: null, required: true, note: "the registry could not be asked" }
        : {
            id: "owner",
            ok: isAddressEqual(owner.v, input.signer),
            required: true,
            note: isAddressEqual(owner.v, input.signer)
              ? `agent #${input.agentId} is owned by the agent's own key`
              : `agent #${input.agentId} is owned by ${owner.v}, not the agent's key`,
          },
    );
  }

  checks.push(await consentCheck(d.ens, name, input.signer, recordsChainId, input.now));
  checks.push(await paymentCheck(d.ens, name));
  if (input.sealFingerprint) {
    const { state: _state, ...check } = await sealKeyCheck(d.ens, name, input.sealFingerprint);
    checks.push(check);
  }

  const required = checks.filter((c) => c.required);
  const bad = required.find((c) => c.ok === false);
  const unknown = required.find((c) => c.ok === null);
  const status = bad ? "mismatch" : unknown ? "unreachable" : "verified";
  return {
    ...base,
    status,
    checks,
    reason: bad ? bad.note : unknown ? unknown.note : null,
  };
}

async function consentCheck(
  ens: EnsReads,
  name: string,
  signer: Address,
  recordsChainId: number,
  now?: number,
): Promise<Check> {
  const listed = await attempt(() => ens.data(name, accountsKey(HEDERA_CHAIN_ID)));
  const none = (note: string): Check => ({ id: "consent", ok: false, required: false, note });
  if (listed === null)
    return { id: "consent", ok: null, required: false, note: "ENS could not be asked" };
  const accounts = listed.v ? decodeAccounts(listed.v) : null;
  if (!accounts?.some((a) => isAddressEqual(a, signer)))
    return none("the name doesn't list the agent's key as an account it operates");
  const proof = await attempt(() => ens.data(name, proofKey(HEDERA_CHAIN_ID, signer)));
  const decoded = proof?.v ? decodeProof(proof.v) : null;
  if (!decoded) return none("the agent's key has not signed its consent to be listed");
  const ok = await consentValid(
    {
      name,
      recordsChainId,
      accountChainId: HEDERA_CHAIN_ID,
      account: signer,
      expiresAt: decoded.expiresAt,
    },
    decoded.signature,
    now,
  );
  return {
    id: "consent",
    ok,
    required: false,
    note: ok
      ? "the agent's key signed its consent to be listed by this name (ENSIP-28)"
      : "the signed consent is invalid or expired",
  };
}

async function paymentCheck(ens: EnsReads, name: string): Promise<Check> {
  const r = await attempt(() => ens.data(name, PAYMENT_KEY));
  if (r === null)
    return { id: "payment", ok: null, required: false, note: "ENS could not be asked" };
  const prefs = r.v ? parsePaymentPreference(r.v as Hex) : null;
  const hedera = prefs?.find((p) => p.chainId === HEDERA_CHAIN_ID && p.token);
  return {
    id: "payment",
    ok: !!hedera,
    required: false,
    note: hedera
      ? `it prefers to be paid in the token ${hedera.token} on Hedera (ENSIP-31)`
      : "the name doesn't say it is paid on Hedera",
  };
}

/** Thrown by `assertHirable`: the name an agent claims isn't proven to be that agent. */
export class EnsMismatchError extends Error {
  constructor(readonly verification: Verification) {
    super(
      `${verification.name} is not verified as this agent (${verification.reason ?? verification.status}).`,
    );
    this.name = "EnsMismatchError";
  }
}

/**
 * The gate before hiring: refuse on a mismatch. When ENS couldn't be asked the result is
 * "unreachable": by default hiring goes on (the market's own checks still apply) with no
 * badge; `strict` refuses then too.
 */
export function assertHirable(v: Verification, opts: { strict?: boolean } = {}): void {
  if (v.status === "mismatch" || (opts.strict && v.status === "unreachable"))
    throw new EnsMismatchError(v);
}
