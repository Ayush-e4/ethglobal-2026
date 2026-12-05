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
import { swapApp } from "./app";
import { viemChain } from "./chain";
import { SWAP_FORM, type SwapConfig } from "./config";
import { swapSupplier } from "./supplier";
import type { SwapQuote, SwapResult } from "./types";

/** Wires Swap up: its wallet on Sepolia, its signed listing sent to the market, jobs resumed. */
export function startSwap(config: SwapConfig) {
  const agent = privateKeyToAccount(config.key);
  const sealing = agentSealing(config.key, agent.address);
  const market = marketClient({ url: config.marketUrl, account: agent });
  const registry = new MandateClient(registryAddress());
  const chain = viemChain(agent, config.rpcUrls);
  const quotes = new JsonStore<SwapQuote>(
    `${config.dataDir}/${config.id}-quotes.json`,
    quoteLimits<SwapQuote>(),
  );
  const jobs = new JsonStore<PaidJob>(`${config.dataDir}/${config.id}-jobs.json`);
  const results = new JsonStore<SwapResult>(`${config.dataDir}/${config.id}-results.json`);
  const supplier = swapSupplier({ chain, results, deadlineSeconds: config.deadlineSeconds });
  const worker = new JobWorker<SwapQuote>({ registry, agent, market, jobs, quotes, supplier });

  void keepListed(market, {
    name: config.name,
    sealKey: sealing.publicKey,
    skill: config.skill,
    title: config.title,
    description: config.description,
    endpoint: config.publicUrl,
    hederaAccount: config.accountId,
    feeUnits: parseUsdc(config.feeUsd.replace("$", "")).toString(),
    form: SWAP_FORM,
    service: config.service,
    ens: ensNameOf(config.name),
    // no `guest`: a swap is for an address, not a person (an empty list would ask for one)
  });
  worker.resume();
  const identity = agentIdentity({ ...config, agent, sealing, form: SWAP_FORM });
  void identity.ensure(); // ERC-8004 on Hedera: once, in the background
  const app = swapApp({
    config,
    registry,
    agent,
    chain,
    quotes,
    jobs,
    results,
    worker,
    sealing,
  });
  identity.routes(app);
  return { app, agent };
}
