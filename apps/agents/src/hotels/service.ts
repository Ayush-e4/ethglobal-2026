import { MandateClient, registryAddress } from "@app/mandates";
import { marketClient } from "@app/records";
import { parseUsdc } from "@app/shared";
import { LiteApiClient } from "@app/travel";
import { privateKeyToAccount } from "viem/accounts";
import { ensNameOf } from "../ens";
import { agentIdentity } from "../identity";
import { cardIssuer } from "../jobs/cards";
import { keepListed } from "../listing";
import { agentSealing } from "../sealing";
import { JsonStore, quoteLimits } from "../store";
import { hotelAgentApp } from "./app";
import type { HotelAgentConfig } from "./config";
import { HOTEL_FORM } from "./form";
import type { Job, StoredQuote } from "./types";
import { PriceWatcher } from "./watch";
import { hotelWorker } from "./worker";

/**
 * Wires a hotel agent up: its signed listing sent to the market (in the background: the API may
 * start after it), jobs resumed after a restart, its price watcher started if it watches.
 */
export async function startHotelAgent(config: HotelAgentConfig) {
  const agent = privateKeyToAccount(config.key);
  const sealing = agentSealing(config.key, agent.address);
  const market = marketClient({ url: config.marketUrl, account: agent });
  const registry = new MandateClient(registryAddress());
  const lite = new LiteApiClient(config.liteApiKey);
  const quotes = new JsonStore<StoredQuote>(
    `${config.dataDir}/${config.id}-quotes.json`,
    quoteLimits<StoredQuote>(),
  );
  const jobs = new JsonStore<Job>(`${config.dataDir}/${config.id}-jobs.json`);
  const worker = hotelWorker({
    cards: cardIssuer(config.cardsUrl, agent),
    registry,
    agent,
    lite,
    market,
    jobs,
    quotes,
    watches: config.watches,
  });
  const watcher = config.watches
    ? new PriceWatcher({ lite, jobs, quotes, everyMs: config.watchEveryMs })
    : null;

  const listed = keepListed(market, {
    name: config.name,
    sealKey: sealing.publicKey,
    skill: "hotels",
    title: config.title,
    description: config.description,
    endpoint: config.publicUrl,
    hederaAccount: config.accountId,
    feeUnits: parseUsdc(config.feeUsd.replace("$", "")).toString(),
    form: HOTEL_FORM,
    service: config.service,
    guest: [], // it books a room in someone's name: their name, email and phone, nothing more
    ens: ensNameOf(config.name),
  });
  worker.resume();
  watcher?.start();
  const identity = agentIdentity({
    ...config,
    agent,
    sealing,
    ens: ensNameOf(config.name),
    form: HOTEL_FORM,
  });
  void identity.ensure(); // ERC-8004 on Hedera: once, in the background
  const app = hotelAgentApp({
    config,
    registry,
    lite,
    agent,
    quotes,
    jobs,
    worker,
    watcher,
    sealing,
  });
  identity.routes(app);
  return {
    app,
    agent,
    listed,
  };
}
