// Gives each of our agents (StayWise, PriceGuard, SkyHop, Bank Check, Browse, Uniswap Price, Uniswap Swap, Scout, Quill, Uniswap TWAP) its own key: a Hedera account
// (paid into, marks deliveries) whose EVM address also signs its market records (listing, offers,
// deliveries). Funded from the operator (HBAR). Safe to re-run (tops up HBAR running low); keys
// go straight into .env, never on screen.
// Run: pnpm --filter @app/agents agents-setup
import { resolve } from "node:path";
import {
  account,
  associateToken,
  createAccount,
  createClient,
  createTopic,
  formatHbar,
  hashscan,
  loadConfig,
  Mirror,
  NETWORKS,
  transferHbar,
  transferToken,
  upsertEnv,
} from "@app/hedera";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { BROWSE } from "../src/browser/config";
import { SKYHOP } from "../src/flights/config";
import { HOTEL_AGENTS } from "../src/hotels/config";
import { BANKCHECK } from "../src/lookups/bankcheck";
import { UNISWAP_TWAP } from "../src/lookups/twap";
import { UNISWAP_PRICE } from "../src/lookups/uniswap";
import { QUILL } from "../src/quill/config";
import { SCOUT } from "../src/scout/config";
import { SWAP } from "../src/swap/config";

const ENV_PATH = resolve(import.meta.dirname, "../../../.env");
const config = loadConfig();
const link = hashscan(config.network);
const mirror = new Mirror(NETWORKS[config.network].mirrorUrl);

// `--only quill,uniswap_twap`: just those agents (by their env prefix), nothing else is touched.
const only = process.argv
  .find((x) => x.startsWith("--only="))
  ?.slice(7)
  .toUpperCase()
  .split(",");
const fleet = [
  ...Object.values(HOTEL_AGENTS),
  SKYHOP,
  BANKCHECK,
  BROWSE,
  UNISWAP_PRICE,
  SWAP,
  SCOUT,
  QUILL,
  UNISWAP_TWAP,
].filter((a) => !only || only.includes(a.env));
const dry = process.argv.includes("--dry-run");
// HBAR each new account starts with (and a top-up brings): 30 unless SETUP_HBAR says less.
const HBAR = Number(process.env.SETUP_HBAR) > 0 ? Number(process.env.SETUP_HBAR) : 30;

for (const a of fleet) {
  if (dry) {
    const has = process.env[`${a.env}_PRIVATE_KEY`] && process.env[`${a.env}_ACCOUNT_ID`];
    console.log(
      `[dry run] ${a.name}: ${has ? "has an account, would only top up HBAR if low" : `would create a Hedera account with ${HBAR} HBAR and associate USDC`}`,
    );
    continue;
  }
  let key = process.env[`${a.env}_PRIVATE_KEY`] as Hex | undefined;
  let accountId = process.env[`${a.env}_ACCOUNT_ID`];
  if (!key || !accountId) {
    const client = createClient(config.network, account(config, "operator"));
    const made = await createAccount(client, { initialHbar: HBAR, memo: `${a.name} agent` });
    client.close();
    key = `0x${made.key}`;
    accountId = made.id;
    process.env[`${a.env}_PRIVATE_KEY`] = key; // read again below (Scout's books)
    process.env[`${a.env}_ACCOUNT_ID`] = accountId;
    upsertEnv(ENV_PATH, { [`${a.env}_PRIVATE_KEY`]: key, [`${a.env}_ACCOUNT_ID`]: accountId });
    console.log(
      `${a.name} Hedera account ${accountId} with ${HBAR} HBAR: ${link.account(accountId)}`,
    );
  } else {
    // Marking a job delivered (it schedules the payout) costs about 3 HBAR: keep 15 or more.
    const tinybars = (await mirror.balances(accountId))?.tinybars ?? BigInt(0);
    if (tinybars < BigInt(15 * 100_000_000)) {
      const operator = account(config, "operator");
      const client = createClient(config.network, operator);
      const tx = await transferHbar(client, { from: operator.id, to: accountId, hbar: HBAR });
      client.close();
      console.log(
        `${a.name} Hedera account ${accountId} topped up with ${HBAR} HBAR: ${link.tx(tx)}`,
      );
    } else console.log(`${a.name} Hedera account ${accountId}: ${formatHbar(tinybars)}`);
  }

  // Paid in USDC through the registry (a contract): the account must hold the token already, as
  // an automatic association doesn't happen for a payment the facilitator first simulates.
  const usdc = NETWORKS[config.network].usdcTokenId;
  const held = (await mirror.balances(accountId))?.tokens[usdc];
  if (held === undefined) {
    const client = createClient(config.network, account(config, "operator"));
    const tx = await associateToken(client, { id: accountId, key: key.slice(2) }, usdc);
    client.close();
    console.log(`${a.name} can now be paid in USDC (${usdc}): ${link.tx(tx)}`);
  }

  console.log(`${a.name} signs its market records as ${privateKeyToAccount(key).address}`);
  if (a === SWAP)
    console.log(
      `${a.name} swaps from this same address on Ethereum Sepolia: send it Sepolia ETH (docs/swap.md)`,
    );
}

if (dry) process.exit(0);

// Scout runs a business: it fronts its costs from its own account, so it needs a little test USDC
// (from the operator), and its books go on its own public topic that only its key can write to.
const scoutKey = process.env.SCOUT_PRIVATE_KEY as Hex | undefined;
const scoutId = process.env.SCOUT_ACCOUNT_ID;
if (scoutKey && scoutId && (!only || only.includes("SCOUT"))) {
  const operator = account(config, "operator");
  const client = createClient(config.network, operator);
  try {
    const held = (await mirror.balances(scoutId))?.tokens[NETWORKS[config.network].usdcTokenId];
    if ((held ?? BigInt(0)) >= BigInt(200_000))
      console.log(`Scout holds ${held} USDC units to front its costs`);
    else {
      const tx = await transferToken(client, {
        tokenId: NETWORKS[config.network].usdcTokenId,
        from: operator.id,
        to: scoutId,
        units: BigInt(500_000),
        memo: "Scout working capital",
      });
      console.log(`Scout topped up with 0.5 USDC to front its costs: ${link.tx(tx)}`);
    }
    if (process.env.SCOUT_BOOKS_TOPIC_ID)
      console.log(`Scout books ${process.env.SCOUT_BOOKS_TOPIC_ID} (already set up)`);
    else {
      const { topicId } = await createTopic(client, {
        memo: "Shikigami Scout books (revenue and costs)",
        writerKey: scoutKey.slice(2),
      });
      upsertEnv(ENV_PATH, { SCOUT_BOOKS_TOPIC_ID: topicId });
      console.log(
        `Scout books ${topicId} created (no admin key, only Scout can write): ${link.topic(topicId)}`,
      );
    }
  } finally {
    client.close();
  }
}
