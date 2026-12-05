// Gives this agent a key and a Hedera testnet account that can be paid.
// Run from the agent's folder: pnpm --filter <agent> setup-agent [--dry-run] [--hbar 30]
// Needs HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in its .env: your own testnet account (free,
// portal.hedera.com), which pays for the agent's account. --dry-run sends nothing.
import { resolve } from "node:path";
import {
  account,
  associateToken,
  createAccount,
  createClient,
  hashscan,
  loadConfig,
  Mirror,
  NETWORKS,
  transferHbar,
  upsertEnv,
} from "@app/hedera";
import { runSetup, type SetupOps } from "../src/setup";

const env = process.env;
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const at = args.indexOf("--hbar");
const hbar = at >= 0 ? Number(args[at + 1]) : 30;
if (!Number.isFinite(hbar) || hbar <= 0) throw new Error("--hbar needs a number of HBAR");

const envPath = resolve(process.cwd(), ".env");
const network = (env.HEDERA_NETWORK as "testnet" | "mainnet" | undefined) ?? "testnet";
if (network !== "testnet") throw new Error("agents are built on Hedera testnet");
const mirror = new Mirror(NETWORKS[network].mirrorUrl);
const link = hashscan(network);

/** Your operator pays: made only when something is sent (a dry run never needs your credentials). */
const operator = () => {
  const config = loadConfig({ ...env, HEDERA_NETWORK: network });
  const op = account(config, "operator");
  return { op, client: createClient(network, op) };
};
const ops: SetupOps = {
  balances: (id) => mirror.balances(id),
  async createAccount(key, h, memo) {
    const { client } = operator();
    try {
      const made = await createAccount(client, { initialHbar: h, memo, key });
      return { id: made.id, tx: made.transactionId };
    } finally {
      client.close();
    }
  },
  async topUp(to, h) {
    const { op, client } = operator();
    try {
      return await transferHbar(client, { from: op.id, to, hbar: h });
    } finally {
      client.close();
    }
  },
  async associate(id, key) {
    const { client } = operator();
    try {
      return await associateToken(client, { id, key }, NETWORKS[network].usdcTokenId);
    } finally {
      client.close();
    }
  },
};

const name = env.npm_package_name ?? "the agent";
const r = await runSetup({
  env,
  name,
  usdcTokenId: NETWORKS[network].usdcTokenId,
  hbar,
  dry,
  ops,
  writeEnv: (entries) => upsertEnv(envPath, entries),
  link,
});
console.log(
  dry
    ? "\nDry run: nothing was sent. Run it again without --dry-run to do the above."
    : `\nDone. Next: pnpm --filter ${name} start`,
);
if (r.actions.length === 0 && !dry) console.log("Nothing to do: it was already set up.");
