import { viemEnsReads } from "@app/ens";
import { MandateClient, registryAddress, tokenIdToEvmAddress } from "@app/mandates";
import { marketClient } from "@app/records";
import { parseUsdc } from "@app/shared";
import { HederaIds } from "@app/x402";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ensNameOf } from "../ens";
import { agentIdentity } from "../identity";
import type { PaidJob } from "../jobs/types";
import { JobWorker } from "../jobs/worker";
import { keepListed } from "../listing";
import { agentSealing } from "../sealing";
import { JsonStore, quoteLimits } from "../store";
import { scoutApp } from "./app";
import { Buyer } from "./buyer";
import { SCOUT_FORM, type ScoutConfig } from "./config";
import { openAiLuna } from "./inference";
import { Ledger, type StoredLine } from "./ledger";
import { ScoutPayer } from "./payer";
import { costPlus, expectedCost, typicalInference } from "./pricing";
import { Researcher } from "./research";
import { sealedHire } from "./sealed-hire";
import { type PendingSub, SubEscrows } from "./subescrow";
import { type PriceFor, type ScoutQuote, scoutSupplier } from "./supplier";
import { Suppliers } from "./suppliers";
import { hederaBooksTopic } from "./topic";
import { marketRecord, verifyAgent } from "./trust";

/**
 * Wires Scout up: its signed listing sent to the market, its ERC-8004 identity, its books (signed
 * lines on disk and on its own HCS topic), and the worker that does paid jobs and files each one's
 * revenue (when delivered) and any refund.
 */
export async function startScout(config: ScoutConfig) {
  const agent = privateKeyToAccount(config.key);
  const sealing = agentSealing(config.key, agent.address);
  const market = marketClient({ url: config.marketUrl, account: agent });
  const registry = new MandateClient(registryAddress());
  const ids = new HederaIds(config.mirrorUrl);
  const quotes = new JsonStore<ScoutQuote>(
    `${config.dataDir}/scout-quotes.json`,
    quoteLimits<ScoutQuote>(),
  );
  const jobs = new JsonStore<PaidJob>(`${config.dataDir}/scout-jobs.json`);
  const ledger = new Ledger({
    store: new JsonStore<StoredLine>(`${config.dataDir}/scout-books.json`),
    account: agent,
    topic: config.booksTopicId
      ? hederaBooksTopic({
          network: config.network,
          topicId: config.booksTopicId,
          account: { id: config.accountId, key: config.key },
        })
      : null,
  });
  const payer = new ScoutPayer({
    registry,
    ids,
    agent,
    ownerAccount: config.accountId,
    token: tokenIdToEvmAddress(config.usdcTokenId),
    hires: config.hires,
    saved: new JsonStore(`${config.dataDir}/scout-mandate.json`),
  });
  // Lookups paid into escrow are settled here: released when the answer checks out, else disputed.
  const subs = new SubEscrows({
    registry,
    agent,
    ledger,
    pending: new JsonStore<PendingSub>(`${config.dataDir}/scout-subhires.json`),
  });
  // Where it buys: every agent on the market that sells the skill, checked, then the best value.
  const suppliers = new Suppliers({
    marketUrl: config.marketUrl,
    fixed: config.hires,
    verify: async (r) => sealedHire(viemEnsReads(), r, await verifyAgent(r)),
    address: (account) => ids.evmAddress(account),
    exclude: config.exclude,
    pinnedOnly: config.pinnedOnly,
  });
  const buyer = new Buyer({ suppliers, ledger, escrow: config.escrowSubhires });
  // Cost-plus: what a brief on this topic should cost to make, plus the margin it aims for.
  const price: PriceFor = async (topic) =>
    costPlus(
      await expectedCost(topic, {
        cheapest: (skill) => suppliers.cheapest(skill),
        fallback: (skill) => config.hires.find((h) => h.skill === skill)?.feeUnits ?? BigInt(0),
        inferenceUnits: typicalInference(ledger.all().map((l) => l.record)),
      }),
      config.range,
    );
  const researcher = new Researcher({
    buyer,
    luna: openAiLuna(config.openAiKey),
    ledger,
    hires: config.hires,
    pay: config.escrowSubhires
      ? async (h, input, job, sealed) =>
          payer
            .payEscrowed(h, input, sealed)
            .catch(async (e: Error & { escrowId?: Hex; payee?: Address }) => {
              if (e.escrowId && e.payee)
                await subs.adopt(e.escrowId, job, h, e.payee, h.feeUnits).catch(() => null);
              throw e;
            })
      : (h, input, _job, sealed) => payer.pay(h, input, sealed),
    commit: sealing.commit,
    settle: config.escrowSubhires ? (s) => subs.settle(s) : undefined,
    verify: async (h) => {
      const record = await marketRecord(config.marketUrl, await ids.evmAddress(h.accountId));
      return record
        ? sealedHire(viemEnsReads(), record, await verifyAgent(record))
        : { ok: false, reason: "the market has no record of it" };
    },
  });

  const worker = new JobWorker<ScoutQuote>({
    registry,
    agent,
    market,
    jobs,
    quotes,
    supplier: scoutSupplier(researcher),
    // Revenue is booked when Hedera says the job is delivered, with who paid.
    onDelivered: async (job) => {
      const quote = quotes.get(job.quoteKey);
      if (!quote) return;
      const escrow = await registry.getEscrow(job.escrowId);
      const owner = (await registry.getMandate(escrow.mandateId)).owner;
      const account = await ids.idOf(owner).catch(() => undefined);
      await ledger.add({
        id: `rev-${job.escrowId.slice(2, 14)}`,
        kind: "revenue",
        category: "hire",
        job: job.escrowId,
        amountUnits: quote.feeUnits,
        // What was asked stays private: the line carries a commitment, not the topic.
        description: `Fee for a research brief (request ${sealing.commit("brief", quote.topic)}), held in escrow, paid out by Hedera after the review window`,
        counterparty: { ...(account?.startsWith("0.0.") ? { account } : {}), address: owner },
        ...(job.deliveredTx ? { tx: job.deliveredTx } : {}),
      });
    },
    // A fee given back after it was booked as revenue is a cost, so the margin stays honest.
    onRefunded: async (job) => {
      const revenue = ledger.forJob(job.escrowId).find((l) => l.record.kind === "revenue");
      if (!revenue) return;
      await ledger.add({
        id: `refund-${job.escrowId.slice(2, 14)}`,
        kind: "cost",
        category: "refund",
        job: job.escrowId,
        amountUnits: revenue.record.amountUnits,
        description: `Fee refunded to the buyer: ${job.note ?? "refunded"}`.slice(0, 200),
        ...(revenue.record.counterparty ? { counterparty: revenue.record.counterparty } : {}),
        ...(job.refundTx ? { tx: job.refundTx } : {}),
      });
    },
  });

  void keepListed(market, {
    name: config.name,
    ens: ensNameOf(config.name), // its ENS name: the market verifies it, and the seal key it commits to
    sealKey: sealing.publicKey,
    skill: config.skill,
    title: config.title,
    description: config.description,
    endpoint: config.publicUrl,
    hederaAccount: config.accountId,
    feeUnits: parseUsdc(config.feeUsd.replace("$", "")).toString(),
    form: SCOUT_FORM,
    service: config.service,
    // no `guest`: a brief is for nobody in particular, so there is no traveller step
  });
  worker.resume();
  setInterval(() => void ledger.publishPending(), 60_000).unref(); // lines that missed the topic
  setInterval(() => void subs.sweep(), 60_000).unref(); // late deliveries, refunds, reclaims
  void subs.sweep();
  void ledger.publishPending();
  const identity = agentIdentity({ ...config, agent, sealing, form: SCOUT_FORM });
  void identity.ensure(); // ERC-8004 on Hedera: once, in the background
  const app = scoutApp({ config, registry, agent, quotes, jobs, worker, ledger, sealing, price });
  identity.routes(app);
  return { app, agent, ledger };
}
