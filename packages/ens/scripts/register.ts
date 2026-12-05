// Registers the fleet's parent name on ENSv2 (Sepolia) and sets it up as a subtree: an owned
// PermissionedResolver (records, with per-record roles) and a UserRegistry (the subnames).
// Safe to re-run: every step checks what already exists first.
//   pnpm --filter @app/ens ens:register [--dry-run]
import {
  ALL_ROLES,
  erc20Abi,
  factoryAbi,
  ownedResolverSalt,
  permissionedResolverAbi,
  proxyAddress,
  registrarAbi,
  registryAbi,
  sepoliaV2,
  tokenLabelId,
  universalResolverAbi,
  userRegistryAbi,
  userRegistrySalt,
} from "@app/ens/v2";
import {
  type Address,
  encodeFunctionData,
  type Hex,
  isAddressEqual,
  toHex,
  zeroAddress,
  zeroHash,
} from "viem";
import { packetToBytes } from "viem/ens";
import {
  type Chain,
  chain,
  DRY,
  log,
  need,
  readState,
  send,
  sleep,
  wouldWork,
  writeState,
} from "./lib";

const UR = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as Address;
const DURATION = BigInt(process.env.ENS_DURATION_SECONDS ?? 365 * 24 * 3600);

const code = async (c: Chain, a: Address) => (await c.pub.getCode({ address: a })) ?? "0x";
const has = async (c: Chain, a: Address) => (await code(c, a)) !== "0x";

/** Deploys a proxy of `impl` through the factory unless one is already there. Returns its address. */
async function proxy(
  c: Chain,
  what: string,
  impl: Address,
  salt: bigint,
  init: Hex,
  factory: Address,
) {
  const proxyLogic = (await c.pub.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: "proxyLogic",
  })) as Address;
  const at = proxyAddress({ factory, proxyLogic, deployer: c.account.address, salt });
  if (await has(c, at)) log(`${what}: already at ${at}`);
  else {
    log(`${what}: deploying at ${at}`);
    await send(c, `deploy ${what}`, {
      address: factory,
      abi: factoryAbi,
      functionName: "deployProxy",
      args: [impl, salt, init],
    });
  }
  return at;
}

async function main() {
  const parent = need("ENS_PARENT_NAME").toLowerCase();
  const [label, tld, ...extra] = parent.split(".");
  if (!label || tld !== "eth" || extra.length)
    throw new Error("ENS_PARENT_NAME must look like shikigami.eth");
  const c = chain();
  const d = sepoliaV2();
  const me = c.account.address;
  log(`${DRY ? "[dry run] " : ""}${parent} on Sepolia, owner ${me}`);

  const v2 = await c.pub
    .readContract({ address: UR, abi: universalResolverAbi, functionName: "isENSv2" })
    .catch(() => false);
  if (!v2)
    throw new Error("Sepolia's Universal Resolver doesn't report ENSv2: nothing to register on.");

  // 1. The fleet's resolver: records for the parent and every agent under it.
  const resolver = await proxy(
    c,
    "resolver",
    d.resolverImplementation,
    ownedResolverSalt(me),
    encodeFunctionData({
      abi: permissionedResolverAbi,
      functionName: "initialize",
      args: [[{ account: me, roleBitmap: ALL_ROLES }], []],
    }),
    d.resolverFactory,
  );

  // 2. The fleet's subregistry: where the agents' subnames live (the parent owner may mint them).
  let impl: Address | undefined;
  for (const i of d.userRegistryImplementations)
    if (await has(c, i)) {
      impl = i;
      break;
    }
  if (!impl) throw new Error("no UserRegistry implementation has code: set ENS_USER_REGISTRY_IMPL");
  const subregistry = await proxy(
    c,
    "subregistry",
    impl,
    userRegistrySalt(parent),
    encodeFunctionData({
      abi: userRegistryAbi,
      functionName: "initialize",
      args: [[{ account: me, roleBitmap: ALL_ROLES }]],
    }),
    d.resolverFactory,
  );

  // 3. The name itself.
  const available = (await c.pub.readContract({
    address: d.registrar,
    abi: registrarAbi,
    functionName: "isAvailable",
    args: [label],
  })) as boolean;
  if (available) await register(c, d, label, me, resolver, subregistry);
  else {
    const owner = (await c.pub.readContract({
      address: d.ethRegistry,
      abi: registryAbi,
      functionName: "findOwner",
      args: [label],
    })) as Address;
    if (!isAddressEqual(owner, me))
      throw new Error(
        `${parent} is registered to ${owner}, not this wallet: pick another ENS_PARENT_NAME.`,
      );
    log(`${parent}: already registered to this wallet`);
  }

  // 4. Wired up: its subregistry and resolver are ours (set at registration; fixed if not).
  const state = (await c.pub.readContract({
    address: d.ethRegistry,
    abi: registryAbi,
    functionName: "getState",
    args: [tokenLabelId(label)],
  })) as { status: number; tokenId: bigint };
  if (state.status !== 2)
    return log(DRY ? "  [dry run] stopping: the name isn't registered yet" : "not registered?");
  const sub = (await c.pub.readContract({
    address: d.ethRegistry,
    abi: registryAbi,
    functionName: "getSubregistry",
    args: [label],
  })) as Address;
  if (isAddressEqual(sub, zeroAddress))
    await send(c, "set the subregistry", {
      address: d.ethRegistry,
      abi: registryAbi,
      functionName: "setSubregistry",
      args: [state.tokenId, subregistry],
    });
  else log(`subregistry: ${sub}`);
  const [found] = (await c.pub.readContract({
    address: UR,
    abi: universalResolverAbi,
    functionName: "findResolver",
    args: [toHex(packetToBytes(parent))],
  })) as readonly [Address, ...unknown[]];
  if (!isAddressEqual(found, resolver))
    await send(c, "set the resolver", {
      address: d.ethRegistry,
      abi: registryAbi,
      functionName: "setResolver",
      args: [tokenLabelId(label), resolver],
    });
  else log(`resolver: ${found}`);
  log(`\nDone. Next: pnpm --filter @app/ens ens:agents`);
}

/** Commit, wait, pay (MockUSDC), reveal: the registrar's two-step registration. */
async function register(
  c: Chain,
  d: ReturnType<typeof sepoliaV2>,
  label: string,
  me: Address,
  resolver: Address,
  subregistry: Address,
) {
  const price = (await c.pub.readContract({
    address: d.registrar,
    abi: registrarAbi,
    functionName: "getRegisterPrice",
    args: [label, DURATION, d.paymentToken],
  })) as [bigint, bigint];
  const total = price[0] + price[1];
  log(
    `${label}.eth is available: ${total} (token units) for ${DURATION}s, paid in ${d.paymentToken}`,
  );
  const balance = (await c.pub.readContract({
    address: d.paymentToken,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [me],
  })) as bigint;
  if (balance < total) {
    const call = {
      address: d.paymentToken,
      abi: erc20Abi,
      functionName: "mint",
      args: [me, total - balance],
    };
    if (await wouldWork(c, call)) await send(c, "mint the test stablecoin to pay the fee", call);
    else
      throw new Error(
        `The wallet has ${balance} of the payment token ${d.paymentToken}, the fee is ${total}, and it can't be minted: get some first.`,
      );
  }
  const allowance = (await c.pub.readContract({
    address: d.paymentToken,
    abi: erc20Abi,
    functionName: "allowance",
    args: [me, d.registrar],
  })) as bigint;
  if (allowance < total)
    await send(c, "approve the registrar to take the fee", {
      address: d.paymentToken,
      abi: erc20Abi,
      functionName: "approve",
      args: [d.registrar, total],
    });

  const file = `commit-${label}.json`;
  let saved = readState<{ secret: Hex; at: number }>(file);
  const secret = saved?.secret ?? (toHex(crypto.getRandomValues(new Uint8Array(32))) as Hex);
  const args = [label, me, secret, subregistry, resolver, DURATION, zeroHash] as const;
  const commitment = (await c.pub.readContract({
    address: d.registrar,
    abi: registrarAbi,
    functionName: "makeCommitment",
    args,
  })) as Hex;
  if (!saved) {
    if (DRY) return log("  [dry run] would commit, wait for the commitment to age, then reveal");
    writeState(file, { secret, at: Date.now() }); // before sending, so a crash can't lose the secret
    await send(c, "commit", {
      address: d.registrar,
      abi: registrarAbi,
      functionName: "commit",
      args: [commitment],
    });
    saved = { secret, at: Date.now() };
    writeState(file, saved);
  }
  const age = Number(
    (await c.pub
      .readContract({ address: d.registrar, abi: registrarAbi, functionName: "MIN_COMMITMENT_AGE" })
      .catch(() => 60n)) as bigint,
  );
  const wait = saved.at + (age + 10) * 1000 - Date.now();
  if (wait > 0) {
    log(`waiting ${Math.ceil(wait / 1000)}s for the commitment to age…`);
    await sleep(wait);
  }
  await send(c, "register", {
    address: d.registrar,
    abi: registrarAbi,
    functionName: "register",
    args: [label, me, secret, subregistry, resolver, DURATION, d.paymentToken, zeroHash],
  });
}

main().catch((err) => {
  console.error(String(err instanceof Error ? err.message : err));
  process.exit(1);
});
