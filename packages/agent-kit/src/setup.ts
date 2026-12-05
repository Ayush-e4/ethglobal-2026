import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/** What setup does to Hedera, so a test (and `--dry-run`) can stand in for it. */
export interface SetupOps {
  /** The account's HBAR and token balances, or null if it doesn't exist. Read-only. */
  balances(id: string): Promise<{ tinybars: bigint; tokens: Record<string, bigint> } | null>;
  /** A new account whose alias is `key`, with `hbar` from your operator account. */
  createAccount(key: string, hbar: number, memo: string): Promise<{ id: string; tx: string }>;
  /** `hbar` from your operator to `to`. Returns the transaction id. */
  topUp(to: string, hbar: number): Promise<string>;
  /** Lets the account hold the test USDC token. Returns the transaction id. */
  associate(id: string, key: string): Promise<string>;
}

/** Marking a job delivered (it schedules the payout) costs about 3 HBAR: keep this much or more. */
export const MIN_HBAR = 15;
const TINYBARS = 100_000_000n;

/**
 * Gives an agent what it needs on Hedera testnet, the way `apps/agents/scripts/setup.ts` does
 * for ours: a key (made here if you have none), a Hedera account for that key funded with HBAR
 * (paid by YOUR operator account), and the test USDC token associated so it can be paid. Safe to
 * re-run: it only tops up a low balance and never makes a second account. `dry`: reads, never
 * sends a transaction, and says what it would do. Keys are written to `.env` by `writeEnv`,
 * never printed.
 */
export async function runSetup(o: {
  env: Record<string, string | undefined>;
  name: string;
  usdcTokenId: string;
  hbar?: number;
  dry?: boolean;
  ops: SetupOps;
  writeEnv(entries: Record<string, string>): void;
  link: { account(id: string): string; tx(id: string): string };
  log?: (line: string) => void;
}): Promise<{ key: string; accountId: string | null; address: string; actions: string[] }> {
  const log = o.log ?? ((l: string) => console.log(l));
  const hbar = o.hbar ?? 30;
  const actions: string[] = [];
  const do_ = (line: string) => {
    actions.push(line);
    log(`${o.dry ? "would: " : ""}${line}`);
  };

  let key = o.env.AGENT_PRIVATE_KEY || "";
  if (!key) {
    key = generatePrivateKey();
    do_("make the agent's key and write AGENT_PRIVATE_KEY to .env");
    if (!o.dry) o.writeEnv({ AGENT_PRIVATE_KEY: key });
  }
  const address = privateKeyToAccount(key as `0x${string}`).address;
  log(`${o.name} signs its market records as ${address}`);

  let accountId = o.env.AGENT_ACCOUNT_ID || null;
  if (!accountId) {
    do_(`create a Hedera account for that key with ${hbar} HBAR from your operator account`);
    if (!o.dry) {
      const made = await o.ops.createAccount(key.slice(2), hbar, `${o.name} agent`);
      accountId = made.id;
      o.writeEnv({ AGENT_ACCOUNT_ID: accountId });
      log(`${o.name} Hedera account ${accountId}: ${o.link.account(accountId)}`);
    }
  } else {
    const bal = await o.ops.balances(accountId).catch(() => null);
    const tinybars = bal?.tinybars ?? 0n;
    if (bal && tinybars >= BigInt(MIN_HBAR) * TINYBARS)
      log(
        `${o.name} Hedera account ${accountId}: ${Number(tinybars / (TINYBARS / 100n)) / 100} HBAR, enough`,
      );
    else {
      do_(`top up ${accountId} with ${hbar} HBAR from your operator account`);
      if (!o.dry) log(`topped up: ${o.link.tx(await o.ops.topUp(accountId, hbar))}`);
    }
  }

  if (accountId) {
    const held = (await o.ops.balances(accountId).catch(() => null))?.tokens[o.usdcTokenId];
    if (held === undefined) {
      do_(`associate test USDC (${o.usdcTokenId}) with ${accountId}, so it can be paid`);
      if (!o.dry)
        log(
          `it can now be paid in USDC: ${o.link.tx(await o.ops.associate(accountId, key.slice(2)))}`,
        );
    } else log(`${o.name} can be paid in USDC (${o.usdcTokenId}) already`);
  } else if (o.dry) do_(`associate test USDC (${o.usdcTokenId}) with the new account`);
  return { key, accountId, address, actions };
}
