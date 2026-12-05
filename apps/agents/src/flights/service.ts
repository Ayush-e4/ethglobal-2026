import { MandateClient, registryAddress } from "@app/mandates";
import { marketClient } from "@app/records";
import { parseUsdc } from "@app/shared";
import { DuffelClient } from "@app/travel";
import { privateKeyToAccount } from "viem/accounts";
import { ensNameOf } from "../ens";
import { agentIdentity } from "../identity";
import { cardIssuer } from "../jobs/cards";
import { JobWorker } from "../jobs/worker";
import { keepListed } from "../listing";
import { agentSealing } from "../sealing";
import { JsonStore, quoteLimits } from "../store";
import { flightAgentApp } from "./app";
import type { FlightAgentConfig } from "./config";
import { FLIGHT_FORM } from "./form";
import { flightSupplier } from "./supplier";
import type { FlightJob, FlightQuote } from "./types";

/** Wires SkyHop up: its signed listing sent to the market (in the background), jobs resumed. */
export async function startFlightAgent(config: FlightAgentConfig) {
  const agent = privateKeyToAccount(config.key);
  const sealing = agentSealing(config.key, agent.address);
  const market = marketClient({ url: config.marketUrl, account: agent });
  const registry = new MandateClient(registryAddress());
  const duffel = new DuffelClient(config.duffelToken);
  const quotes = new JsonStore<FlightQuote>(
    `${config.dataDir}/${config.id}-quotes.json`,
    quoteLimits<FlightQuote>(),
  );
  const jobs = new JsonStore<FlightJob>(`${config.dataDir}/${config.id}-jobs.json`);
  const worker = new JobWorker<FlightQuote>({
    registry,
    agent,
    market,
    jobs,
    quotes,
    supplier: flightSupplier(duffel),
    cards: cardIssuer(config.cardsUrl, agent),
  });

  void keepListed(market, {
    name: config.name,
    sealKey: sealing.publicKey,
    skill: "flights",
    title: config.title,
    description: config.description,
    endpoint: config.publicUrl,
    hederaAccount: config.accountId,
    feeUnits: parseUsdc(config.feeUsd.replace("$", "")).toString(),
    form: FLIGHT_FORM,
    service: config.service,
    guest: ["bornOn", "gender"], // an airline needs them; nobody else gets them
    ens: ensNameOf(config.name),
  });
  worker.resume();
  const identity = agentIdentity({
    ...config,
    agent,
    sealing,
    ens: ensNameOf(config.name),
    form: FLIGHT_FORM,
  });
  void identity.ensure(); // ERC-8004 on Hedera: once, in the background
  const app = flightAgentApp({
    config,
    registry,
    duffel,
    agent,
    quotes,
    jobs,
    worker,
    sealing,
  });
  identity.routes(app);
  return { app, agent };
}
