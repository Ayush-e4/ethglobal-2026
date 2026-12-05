// Gives each of our agents (StayWise, PriceGuard, SkyHop, Bank Check, Browse) its own key: a Hedera account
// (paid into, marks deliveries) whose EVM address also signs its market records (listing, offers,
// deliveries). Funded from the operator (HBAR). Safe to re-run (tops up HBAR running low); keys
// go straight into .env, never on screen.
// Run: pnpm --filter @app/agents agents-setup
import { resolve } from "node:path";
import {
  account,
  createAccount,
  createClient,
  formatHbar,
  hashscan,
  loadConfig,
  Mirror,
  NETWORKS,
  transferHbar,
  upsertEnv,
} from "@app/hedera";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { BROWSE } from "../src/browser/config";
import { SKYHOP } from "../src/flights/config";
import { HOTEL_AGENTS } from "../src/hotels/config";
import { BANKCHECK } from "../src/lookups/bankcheck";

const ENV_PATH = resolve(import.meta.dirname, "../../../.env");
const config = loadConfig();
const link = hashscan(config.network);
const mirror = new Mirror(NETWORKS[config.network].mirrorUrl);

for (const a of [...Object.values(HOTEL_AGENTS), SKYHOP, BANKCHECK, BROWSE]) {
  let key = process.env[`${a.env}_PRIVATE_KEY`] as Hex | undefined;
  let accountId = process.env[`${a.env}_ACCOUNT_ID`];
  if (!key || !accountId) {
    const client = createClient(config.network, account(config, "operator"));
    const made = await createAccount(client, { initialHbar: 30, memo: `${a.name} agent` });
    client.close();
    key = `0x${made.key}`;
    accountId = made.id;
    upsertEnv(ENV_PATH, { [`${a.env}_PRIVATE_KEY`]: key, [`${a.env}_ACCOUNT_ID`]: accountId });
    console.log(`${a.name} Hedera account ${accountId} with 30 HBAR: ${link.account(accountId)}`);
  } else {
    // Marking a job delivered (it schedules the payout) costs about 3 HBAR: keep 15 or more.
    const tinybars = (await mirror.balances(accountId))?.tinybars ?? BigInt(0);
    if (tinybars < BigInt(15 * 100_000_000)) {
      const operator = account(config, "operator");
      const client = createClient(config.network, operator);
      const tx = await transferHbar(client, { from: operator.id, to: accountId, hbar: 30 });
      client.close();
      console.log(`${a.name} Hedera account ${accountId} topped up with 30 HBAR: ${link.tx(tx)}`);
    } else console.log(`${a.name} Hedera account ${accountId}: ${formatHbar(tinybars)}`);
  }

  console.log(`${a.name} signs its market records as ${privateKeyToAccount(key).address}`);
}
