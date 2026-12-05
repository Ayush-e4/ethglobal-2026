import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  type Hex,
  http,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

export const DRY = process.argv.includes("--dry-run");
export const log = (line: string) => console.log(line);

export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see docs/ens.md)`);
  return v;
}

/** The funded Sepolia wallet that owns the namespace: SEPOLIA_PRIVATE_KEY, SEPOLIA_RPC_URL. */
export function chain() {
  const key = need("SEPOLIA_PRIVATE_KEY");
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("SEPOLIA_PRIVATE_KEY isn't a 0x… key");
  const rpc = need("SEPOLIA_RPC_URL");
  const account = privateKeyToAccount(key as Hex);
  const pub = createPublicClient({ chain: sepolia, transport: http(rpc) }) as PublicClient;
  const wallet = createWalletClient({
    account,
    chain: sepolia,
    transport: http(rpc),
  }) as WalletClient;
  return { account, pub, wallet };
}
export type Chain = ReturnType<typeof chain>;

/**
 * Simulates a write first (a revert costs nothing), then sends it and waits for it. With
 * --dry-run it only says what it would send and returns null.
 */
export async function send(
  c: Chain,
  what: string,
  call: { address: Hex; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] },
): Promise<Hex | null> {
  const { request } = await c.pub.simulateContract({ account: c.account, ...call } as never);
  if (DRY) {
    log(`  [dry run] would send: ${what}`);
    return null;
  }
  const hash = await c.wallet.writeContract(request as never);
  const receipt = await c.pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`${what} reverted: ${hash}`);
  log(`  sent: ${what} (https://sepolia.etherscan.io/tx/${hash})`);
  return hash;
}

/** True if the call would succeed (so the function exists and the caller may make it). */
export async function wouldWork(
  c: Chain,
  call: { address: Hex; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] },
) {
  try {
    await c.pub.simulateContract({ account: c.account, ...call } as never);
    return true;
  } catch {
    return false;
  }
}

export const STATE_DIR = new URL("../.data/", import.meta.url).pathname;
export function readState<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(`${STATE_DIR}${file}`, "utf8")) as T;
  } catch {
    return null;
  }
}
export function writeState(file: string, value: unknown) {
  mkdirSync(dirname(`${STATE_DIR}${file}`), { recursive: true });
  writeFileSync(`${STATE_DIR}${file}`, JSON.stringify(value));
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sends already-encoded calldata (a resolver setter), after checking it would not revert. */
export async function sendData(c: Chain, what: string, to: Hex, data: Hex): Promise<Hex | null> {
  await c.pub.call({ account: c.account, to, data });
  if (DRY) {
    log(`  [dry run] would send: ${what}`);
    return null;
  }
  const hash = await c.wallet.sendTransaction({ account: c.account, chain: sepolia, to, data });
  const receipt = await c.pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`${what} reverted: ${hash}`);
  log(`  sent: ${what} (https://sepolia.etherscan.io/tx/${hash})`);
  return hash;
}
