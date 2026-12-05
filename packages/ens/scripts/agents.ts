// Puts every agent on the market under the fleet's parent name, with its records, from its real
// listing and ERC-8004 identity: a subname, text and data records, the agent's own signed
// consent (if its key is in env), and the right to edit its own records. Safe to re-run: it
// only writes what differs.   pnpm --filter @app/ens ens:agents [--dry-run] [--all]
import {
  type AgentProfile,
  accountsKey,
  consentValid,
  dataRecords,
  decodeProof,
  HEDERA_CHAIN_ID,
  hederaCoinType,
  proofKey,
  SELF_EDITABLE_TEXT_KEYS,
  signConsent,
  textRecords,
  viemEnsReads,
} from "@app/ens";
import {
  permissionedResolverAbi,
  ROLE_SET_TEXT,
  registryAbi,
  SUBNAME_OWNER_ROLES,
  sepoliaV2,
  textResource,
  tokenLabelId,
  universalResolverAbi,
} from "@app/ens/v2";
import {
  type Address,
  encodeFunctionData,
  type Hex,
  isAddressEqual,
  toHex,
  zeroAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { packetToBytes } from "viem/ens";
import { type Chain, chain, DRY, log, need, send, sendData, wouldWork } from "./lib";
import { loadProfiles } from "./profiles";

const UR = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as Address;
const RENEW_CONSENT_WITHIN = 60 * 24 * 3600; // sign again when under 60 days are left
const CONSENT_LIFETIME = 365 * 24 * 3600;
const dns = (name: string) => toHex(packetToBytes(name));
const R = permissionedResolverAbi;

async function main() {
  const parent = need("ENS_PARENT_NAME").toLowerCase();
  const c = chain();
  const d = sepoliaV2();
  const profiles = await loadProfiles(parent);
  log(`${DRY ? "[dry run] " : ""}${profiles.length} agent(s) from the market, under ${parent}`);
  const read = (fn: string, args: unknown[], address: Address, abi: readonly unknown[]) =>
    c.pub.readContract({ address, abi, functionName: fn, args } as never);

  const [parentLabel] = parent.split(".") as [string];
  const registry = (await read(
    "getSubregistry",
    [parentLabel],
    d.ethRegistry,
    registryAbi,
  )) as Address;
  if (isAddressEqual(registry, zeroAddress))
    throw new Error(`${parent} has no subregistry: run ens:register first`);
  const [resolver] = (await read(
    "findResolver",
    [dns(parent)],
    UR,
    universalResolverAbi,
  )) as readonly [Address, ...unknown[]];
  const parentState = (await read(
    "getState",
    [tokenLabelId(parentLabel)],
    d.ethRegistry,
    registryAbi,
  )) as { expiry: bigint };

  for (const p of profiles) {
    log(`\n${p.name}  (${p.displayName}, ${p.address})`);
    try {
      if (!(await subname(c, p, registry, resolver, parentState.expiry))) continue;
      await records(c, p, resolver);
      await delegate(c, p, resolver);
    } catch (err) {
      log(`  FAILED: ${String(err instanceof Error ? err.message : err).slice(0, 300)}`);
      process.exitCode = 1;
    }
  }
}

/** The agent's subname, owned by the fleet's wallet, on the parent's resolver. */
async function subname(
  c: Chain,
  p: AgentProfile,
  registry: Address,
  resolver: Address,
  expiry: bigint,
) {
  const label = p.name.split(".")[0] as string;
  const state = (await c.pub.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "getState",
    args: [tokenLabelId(label)],
  })) as { status: number };
  if (state.status === 2) {
    log("  subname: registered");
    return true;
  }
  await send(c, `register ${p.name}`, {
    address: registry,
    abi: registryAbi,
    functionName: "register",
    args: [label, c.account.address, zeroAddress, resolver, SUBNAME_OWNER_ROLES, expiry],
  });
  return !DRY;
}

type Setter = { what: string; data: Hex };

/** Text, address and data records: only the ones that differ from what ENS says now. */
async function records(c: Chain, p: AgentProfile, resolver: Address) {
  const ens = viemEnsReads(c.pub);
  const name = p.name;
  const calls: Setter[] = [];
  const text = (key: string, value: string) => ({
    what: `text ${key}`,
    data: encodeFunctionData({ abi: R, functionName: "setText", args: [dns(name), key, value] }),
  });

  for (const [key, value] of Object.entries(textRecords(p)))
    if ((await ens.text(name, key).catch(() => null)) !== value) calls.push(text(key, value));
  const addr = await ens.addr(name, HEDERA_CHAIN_ID).catch(() => null);
  if (!addr || !isAddressEqual(addr, p.address))
    calls.push({
      what: `address (Hedera, coin type ${hederaCoinType()})`,
      data: encodeFunctionData({
        abi: R,
        functionName: "setAddress",
        args: [dns(name), hederaCoinType(), p.address],
      }),
    });

  const consent = await consentFor(p, ens);
  if (!consent)
    log("  accounts: skipped (the agent's key isn't in env, or its consent is already current)");
  const dataNative = await wouldWork(c, {
    address: resolver,
    abi: R,
    functionName: "setData",
    args: [dns(name), "x", "0x"],
  });
  for (const [key, value] of Object.entries(dataRecords(p, consent.fresh))) {
    if ((await ens.data(name, key).catch(() => null)) === value) continue;
    // A resolver without setData keeps the same value as hex text under the same key (readers check both).
    calls.push(
      dataNative
        ? {
            what: `data ${key}`,
            data: encodeFunctionData({
              abi: R,
              functionName: "setData",
              args: [dns(name), key, value],
            }),
          }
        : text(key, value),
    );
  }
  if (calls.length === 0) return log("  records: up to date");
  log(`  records: ${calls.length} to write (${calls.map((x) => x.what).join(", ")})`);
  const single = { address: resolver, abi: R };
  const multi = { ...single, functionName: "multicall", args: [calls.map((x) => x.data)] };
  if (calls.length > 1 && (await wouldWork(c, multi))) await send(c, "write the records", multi);
  else for (const x of calls) await sendData(c, x.what, resolver, x.data);
}

/**
 * ENSIP-28 consent from the agent's own key (NAME_PRIVATE_KEY in env), unless the one on the
 * name is still valid for a good while. `fresh` is null when there's nothing to (re)write.
 */
async function consentFor(p: AgentProfile, ens: ReturnType<typeof viemEnsReads>) {
  const none = { fresh: null as { expiresAt: bigint; signature: Hex } | null };
  // "Uniswap Price": UNISWAP_PRICE_PRIVATE_KEY (as agents-setup writes it), or UNISWAPPRICE_…
  const up = p.displayName.toUpperCase();
  const key =
    process.env[`${up.replace(/[^A-Z0-9]+/g, "_")}_PRIVATE_KEY`] ??
    process.env[`${up.replace(/[^A-Z0-9]/g, "")}_PRIVATE_KEY`];
  if (!key) return none;
  const account = privateKeyToAccount(key as Hex);
  if (!isAddressEqual(account.address, p.address)) {
    log("  accounts: skipped (that env key isn't this agent's key)");
    return none;
  }
  const now = Math.floor(Date.now() / 1000);
  const listed = await ens.data(p.name, accountsKey(HEDERA_CHAIN_ID)).catch(() => null);
  const proof = decodeProofValue(
    await ens.data(p.name, proofKey(HEDERA_CHAIN_ID, p.address)).catch(() => null),
  );
  const base = {
    name: p.name,
    recordsChainId: 11155111,
    accountChainId: HEDERA_CHAIN_ID,
    account: p.address,
  };
  if (
    listed &&
    proof &&
    (await consentValid({ ...base, expiresAt: proof.expiresAt }, proof.signature, now)) &&
    proof.expiresAt > BigInt(now + RENEW_CONSENT_WITHIN)
  )
    return { fresh: proof }; // still good: re-sending the same value changes nothing
  const expiresAt = BigInt(now + CONSENT_LIFETIME);
  return { fresh: { expiresAt, signature: await signConsent(account, { ...base, expiresAt }) } };
}
const decodeProofValue = (v: Hex | null) => (v ? decodeProof(v) : null);

/** Enhanced Access Control: the agent's own key may edit its own description, context and endpoints. */
async function delegate(c: Chain, p: AgentProfile, resolver: Address) {
  const keys = SELF_EDITABLE_TEXT_KEYS.filter((k) => k !== "agent-endpoint[mcp]" || p.mcpUrl);
  let done = 0;
  for (const key of keys) {
    const has = await c.pub
      .readContract({
        address: resolver,
        abi: R,
        functionName: "hasRoles",
        args: [textResource(p.name, key), ROLE_SET_TEXT, p.address],
      })
      .catch(() => false);
    if (has) {
      done++;
      continue;
    }
    const call = {
      address: resolver,
      abi: R,
      functionName: "authorizeTextRoles",
      args: [dns(p.name), key, p.address, true],
    };
    if (!(await wouldWork(c, call)))
      return log(
        "  delegation: this resolver has no per-record roles (authorizeTextRoles): skipped",
      );
    await send(c, `let the agent edit ${key}`, call);
    done++;
  }
  log(`  delegation: the agent's key can edit ${done} of its records`);
}

main().catch((err) => {
  console.error(String(err instanceof Error ? err.message : err));
  process.exit(1);
});
