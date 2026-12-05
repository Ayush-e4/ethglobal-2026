// Sets up testnet from the operator account: USDC opt-in, one account per role, the two public
// topics (the spend log, and the market's records).
// Safe to re-run: it only creates what's missing, and tops up accounts low on HBAR. New keys go straight into .env, never on screen.
// Run: pnpm setup:testnet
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
  ROLES,
  type Role,
  transferHbar,
  transferToken,
  upsertEnv,
} from "../src";

const ENV_PATH = resolve(import.meta.dirname, "../../../.env");
const config = loadConfig();
const net = NETWORKS[config.network];
const link = hashscan(config.network);
const mirror = new Mirror(net.mirrorUrl);

const operator = account(config, "operator");
const op = await mirror.balances(operator.id);
if (!op) throw new Error(`The operator ${operator.id} doesn't exist on ${config.network}`);
console.log(`operator    ${operator.id}  ${formatHbar(op.tinybars)}`);

// Starting HBAR per role: the relayer and the sponsor pay others' fees, the log writer only its own.
// (A Face ID wallet costs the sponsor about 3 HBAR to make, a spending limit about 2.)
const FUNDING: Partial<Record<Role, number>> = {
  relayer: 20,
  logWriter: 5,
  demoWallet: 30,
  sponsor: 100,
};
const client = createClient(config.network, operator);
try {
  if (net.usdcTokenId in op.tokens) console.log(`usdc        operator can hold ${net.usdcTokenId}`);
  else {
    const tx = await associateToken(client, operator, net.usdcTokenId);
    console.log(`usdc        operator opted in to ${net.usdcTokenId}: ${link.tx(tx)}`);
  }

  for (const [role, hbar] of Object.entries(FUNDING) as [Role, number][]) {
    const existing = config.roles[role];
    if (existing) {
      // Network fees use it up: below half its funding, it's topped up from the operator.
      const tinybars = (await mirror.balances(existing.id))?.tinybars ?? BigInt(0);
      if (tinybars < BigInt(hbar * 50_000_000)) {
        const tx = await transferHbar(client, { from: operator.id, to: existing.id, hbar });
        console.log(
          `${role.padEnd(11)} ${existing.id} topped up with ${hbar} HBAR: ${link.tx(tx)}`,
        );
      } else
        console.log(`${role.padEnd(11)} ${existing.id} ${formatHbar(tinybars)} (already set up)`);
      continue;
    }
    const a = await createAccount(client, { initialHbar: hbar, memo: `ethglobal-2026 ${role}` });
    // Saved right away, so a failure further down never loses a key.
    upsertEnv(ENV_PATH, {
      [`${ROLES[role].env}_ACCOUNT_ID`]: a.id,
      [`${ROLES[role].env}_PRIVATE_KEY`]: a.key,
    });
    config.roles[role] = { id: a.id, key: a.key };
    console.log(`${role.padEnd(11)} ${a.id} created with ${hbar} HBAR: ${link.account(a.id)}`);
  }

  // Test USDC from the operator's: the demo wallet pays demo users' agents, the sponsor gives
  // each new Face ID wallet a little to start with.
  for (const role of ["demoWallet", "sponsor"] as const) {
    const a = account(config, role);
    const held = (await mirror.balances(a.id))?.tokens[net.usdcTokenId] ?? BigInt(0);
    if (held >= BigInt(500_000)) {
      console.log(`${role.padEnd(11)} holds ${held} USDC units`);
      continue;
    }
    const tx = await transferToken(client, {
      tokenId: net.usdcTokenId,
      from: operator.id,
      to: a.id,
      units: BigInt(2_000_000),
      memo: `${role} top-up`,
    });
    console.log(`${role.padEnd(11)} topped up with 2 USDC: ${link.tx(tx)}`);
  }

  if (config.spendLogTopicId) console.log(`log         ${config.spendLogTopicId} (already set up)`);
  else {
    const writer = account(config, "logWriter");
    const { topicId } = await createTopic(client, {
      memo: "ethglobal-2026 public spend log",
      writerKey: writer.key,
    });
    upsertEnv(ENV_PATH, { SPEND_LOG_TOPIC_ID: topicId });
    console.log(`log         ${topicId} created (no admin key): ${link.topic(topicId)}`);
  }

  // The market's public records: listings, deliveries, receipts, ratings, disputes and reviews,
  // written by the API with the same log writer (docs/public-records.md).
  if (config.marketTopicId) console.log(`market      ${config.marketTopicId} (already set up)`);
  else {
    const writer = account(config, "logWriter");
    const { topicId } = await createTopic(client, {
      memo: "Shikigami market records",
      writerKey: writer.key,
    });
    upsertEnv(ENV_PATH, { MARKET_TOPIC_ID: topicId });
    console.log(`market      ${topicId} created (no admin key): ${link.topic(topicId)}`);
  }
} finally {
  client.close();
}
console.log("\nDone. Check everything with: pnpm status:testnet");
