import { MandateClient, registryAddress } from "@app/mandates";
import { marketClient } from "@app/records";
import { parseUsdc } from "@app/shared";
import { privateKeyToAccount } from "viem/accounts";
import { ensNameOf } from "../ens";
import { agentIdentity } from "../identity";
import type { PaidJob } from "../jobs/types";
import { JobWorker } from "../jobs/worker";
import { keepListed } from "../listing";
import { agentSealing } from "../sealing";
import { JsonStore, quoteLimits } from "../store";
import { browseApp } from "./app";
import { Approvals } from "./approvals";
import { BROWSE_FORM, type BrowseConfig } from "./config";
import { makeDriver } from "./drivers";
import { openAiModel } from "./model";
import { runBrowseJob } from "./runner";
import { BrowserHost } from "./session";
import { StepLogs } from "./steps";
import { browseSupplier } from "./supplier";
import type { BrowseQuote, BrowseResult } from "./types";

/** Wires Browse up: its signed listing sent to the market, jobs resumed, screenshots swept. */
export async function startBrowse(config: BrowseConfig) {
  const agent = privateKeyToAccount(config.key);
  const sealing = agentSealing(config.key, agent.address);
  const market = marketClient({ url: config.marketUrl, account: agent });
  const registry = new MandateClient(registryAddress());
  const quotes = new JsonStore<BrowseQuote>(
    `${config.dataDir}/${config.id}-quotes.json`,
    quoteLimits<BrowseQuote>(),
  );
  const jobs = new JsonStore<PaidJob>(`${config.dataDir}/${config.id}-jobs.json`);
  const results = new JsonStore<BrowseResult>(`${config.dataDir}/${config.id}-results.json`);
  const logs = new StepLogs(`${config.dataDir}/${config.id}-steps`, config.shotMinutes);
  const approvals = new Approvals();
  const host = new BrowserHost({ executablePath: config.executablePath });
  const model = openAiModel(config.openAiKey);

  // At most `concurrency` browsers at once: the rest of the jobs wait their turn.
  let running = 0;
  const waiting: (() => void)[] = [];
  const turn = async () => {
    if (running >= config.concurrency) await new Promise<void>((r) => waiting.push(r));
    running++;
  };
  const release = () => {
    running--;
    waiting.shift()?.();
  };

  const supplier = browseSupplier({
    results,
    run: async (quote, escrowId) => {
      await turn();
      try {
        return await runBrowseJob({
          task: quote,
          jobId: escrowId.toLowerCase(),
          limits: config.limits,
          open: (domains) => host.session(domains),
          driver: makeDriver(config.driver, model),
          log: logs.create(escrowId),
          approvals,
        });
      } finally {
        release();
      }
    },
  });
  const worker = new JobWorker<BrowseQuote>({ registry, agent, market, jobs, quotes, supplier });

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
    form: BROWSE_FORM,
    service: config.service,
    // no `guest`: a web task is for nobody in particular (an empty list would ask for a person)
  });
  worker.resume();
  setInterval(() => logs.sweep(), 5 * 60_000).unref();
  const identity = agentIdentity({ ...config, agent, sealing, form: BROWSE_FORM });
  void identity.ensure(); // ERC-8004 on Hedera: once, in the background
  const app = browseApp({
    config,
    registry,
    agent,
    quotes,
    jobs,
    results,
    worker,
    logs,
    approvals,
    sealing,
  });
  identity.routes(app);
  return { app, agent, close: () => host.close() };
}
