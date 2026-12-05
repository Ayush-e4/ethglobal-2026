// Hire Scout from outside Shikigami: discover it, get a quote, pay into escrow over x402, wait.
//   HEDERA_PRIVATE_KEY=0x… pnpm --filter @example/hire-scout start -- --topic "ETH against BTC today"
//   pnpm --filter @example/hire-scout dry-run      (discover + free quote only; sends nothing)
// See README.md. Options: --topic <text>, --agent <url>, --ens <name>, --max <usdc>, --dry-run,
// --a2a (hire over A2A JSON-RPC + the a2a-x402 extension instead of the REST routes)
import { MandateClient } from "@app/mandates";
import { formatUsdc, parseUsdc } from "@app/shared";
import { HederaIds } from "@app/x402";
import { privateKeyToAccount } from "viem/accounts";
import { DEFAULTS } from "./defaults";
import { discover, endpointFromEns } from "./discover";
import { a2aUrl, hireOverA2A } from "./hire-a2a";
import { ensureMandate, openJobResult, payAndBook, waitForJob } from "./pay";
import { getQuote } from "./quote";
import { checkSealKey, newReplyKey } from "./sealed";

const args = process.argv.slice(2).filter((a) => a !== "--");
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i < 0 ? undefined : args[i + 1];
};
const dryRun = args.includes("--dry-run");
const topic = opt("topic") ?? "ETH against BTC today";
const maxUnits = parseUsdc(opt("max") ?? "0.05");
const log = (line: string) => console.log(line);
const hashscan = DEFAULTS.hashscan;

// 1. Discover: by URL, by ENS name, or the default (Scout's public address).
const base =
  opt("agent") ??
  (args.includes("--ens")
    ? await endpointFromEns(opt("ens") ?? DEFAULTS.scoutEns)
    : DEFAULTS.scoutUrl);
const agent = await discover(base);
log(`1. found ${agent.card.name}: ${agent.cardUrl}`);
log(
  `   skills: ${agent.card.skills.map((s) => s.id).join(", ")}   paid to Hedera account ${agent.payee}: ${hashscan}/account/${agent.payee}`,
);
if (agent.card.uaid) log(`   universal agent id: ${agent.card.uaid}`);

// A2A mode: the same hire, entirely over POST /a2a (A2A JSON-RPC, paid with the a2a-x402 extension).
if (args.includes("--a2a")) {
  const url = a2aUrl(agent.card.url, base);
  log(`   A2A endpoint: ${url}`);
  const input = { topic };
  if (dryRun) {
    await hireOverA2A({ url, input, maxUnits, dryRun, log });
    process.exit(0);
  }
  const key = process.env.HEDERA_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key))
    throw new Error("set HEDERA_PRIVATE_KEY to your testnet ECDSA key (or use --dry-run)");
  const account = privateKeyToAccount(key as `0x${string}`);
  const ids = new HederaIds(DEFAULTS.mirrorUrl);
  const ownerId = await ids.idOf(account.address);
  await hireOverA2A({
    url,
    input,
    maxUnits,
    dryRun,
    log,
    pay: {
      registry: new MandateClient(DEFAULTS.registryAddress),
      ids,
      account,
      ownerId,
      payee: await ids.evmAddress(agent.payee),
      mandateFile: ".hire-scout-limit.json",
    },
  });
  process.exit(0);
}

// 2. Quote (free). With --sealed the topic goes to Scout encrypted to its key (docs/sealed-jobs.md):
// only Scout can read it, and its offer comes back sealed to a key made for this hire.
const sealed = args.includes("--sealed");
const seal = sealed ? agent.seal : null;
if (sealed && !seal) throw new Error("this agent publishes no sealing key: run without --sealed");
if (seal) {
  const how = await checkSealKey(seal);
  if (how === "refused")
    throw new Error("its ENS name commits to another sealing key: not sending");
  log(
    `   sealing to ${seal.fingerprint.slice(0, 22)}… (${how === "verified" ? `matches ${seal.ens}'s ENS record` : "key not confirmed by ENS: it is the card's word only"})`,
  );
}
const replyKey = newReplyKey();
const offer = await getQuote(
  agent.quoteUrl,
  { task: agent.card.skills[0]?.id ?? "research", topic },
  maxUnits,
  fetch,
  seal ?? undefined,
);
log(
  `2. quote: "${offer.summary ?? offer.title}" for ${formatUsdc(BigInt(offer.feeUnits))} USDC, valid until ${new Date(offer.expiresAt * 1000).toISOString()}`,
);

const registry = new MandateClient(DEFAULTS.registryAddress);
const ids = new HederaIds(DEFAULTS.mirrorUrl);
const payee = await ids.evmAddress(agent.payee);
if (dryRun) {
  log(`
DRY RUN: nothing was sent. With HEDERA_PRIVATE_KEY set it would now:
  3. create (once) your spending limit on the registry ${hashscan}/contract/${DEFAULTS.registryId}:
     0.10 USDC budget, 0.05 per payment, 2 days, only payable to ${payee}
  4. pay ${formatUsdc(BigInt(offer.feeUnits))} USDC into escrow for quote ${offer.key.slice(0, 10)}… over x402
  5. poll ${agent.quoteUrl.replace(/quote$/, "jobs/<escrowId>")} until the brief is delivered`);
  process.exit(0);
}

const key = process.env.HEDERA_PRIVATE_KEY;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key))
  throw new Error(
    "set HEDERA_PRIVATE_KEY to your testnet ECDSA key as 0x + 64 hex characters (or use --dry-run)",
  );
const account = privateKeyToAccount(key as `0x${string}`);
const ownerId = await ids.idOf(account.address).catch(() => {
  throw new Error(
    `no Hedera account for ${account.address}: create one at portal.hedera.com and fund it with test HBAR`,
  );
});
log(`   you: ${ownerId} (${account.address}): ${hashscan}/account/${ownerId}`);

// 3. Your own spending limit, only to Scout.
const mandateId = await ensureMandate({
  registry,
  account,
  payee,
  need: BigInt(offer.feeUnits),
  file: ".hire-scout-limit.json",
  log: (l) => log(`3. ${l}`),
});

// 4. Pay into escrow over x402 and book.
const booked = await payAndBook({
  registry,
  ids,
  account,
  ownerId,
  mandateId,
  bookUrl: agent.bookUrl,
  quoteKey: offer.key,
  feeUnits: BigInt(offer.feeUnits),
  payee,
  ...(seal ? { sealed: { agent: seal.address, agentKey: seal.key, replyKey } } : {}),
});
log(
  `4. paid ${formatUsdc(BigInt(offer.feeUnits))} USDC into escrow: ${hashscan}/transaction/${booked.payTx}`,
);
log(`   escrow ${booked.escrowId}   job: ${booked.jobUrl}`);

// 5. Wait for the brief.
const job = await waitForJob(booked.jobUrl, { onStatus: (s) => log(`5. job: ${s}`) });
if (job.deliveredTx) log(`   delivered on Hedera: ${hashscan}/transaction/${job.deliveredTx}`);
const result =
  seal && job.sealed
    ? openJobResult(replyKey, seal.address, booked.escrowId, job.sealed).result
    : job.result;
log(
  job.status === "delivered"
    ? `\n${result}\n`
    : `ended as ${job.status}${job.note ? `: ${job.note}` : ""} (the escrow refunds you)`,
);
log(`Your payment is a revenue line on Scout's public books: ${hashscan}/topic/0.0.11743293`);
