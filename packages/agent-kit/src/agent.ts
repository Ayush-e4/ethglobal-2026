import {
  type AgentSealing,
  agentIdentity,
  agentSealing,
  ensNameOf,
  guard,
  JobWorker,
  JsonStore,
  keepListed,
  type PaidJob,
  paidJobRoutes,
  quoteLimits,
  sealedHttp,
} from "@app/agents/kit";
import { MandateClient } from "@app/mandates";
import { type MarketClient, marketClient } from "@app/records";
import { parseUsdc } from "@app/shared";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { privateKeyToAccount } from "viem/accounts";
import { type AgentEnv, loadAgentEnv } from "./config";
import { priceBounds, pricingNote } from "./pricing";
import { quoteRoute } from "./quote";
import { kitSupplier } from "./supplier";
import { type AgentDef, DEFAULT_TERMS, type KitQuote } from "./types";

/** What tests (and unusual setups) swap out: the escrow contract, the market, the files. */
export interface AgentDeps {
  registry?: Pick<MandateClient, "getEscrow" | "getMandate" | "markDelivered" | "refund">;
  market?: Pick<MarketClient, "delivery" | "listing">;
  dataDir?: string;
}

/**
 * Builds a paid agent from a definition: GET /health, GET /quote (free, signed offers), POST
 * /book (paid over x402 into escrow, terms checked), GET /jobs/:id, the dispute and cancel
 * routes, the worker that runs your `run` after the undo window and marks the job delivered on
 * Hedera, an A2A + ERC-8004 agent card, and rate limits. Nothing leaves the process until `start`.
 */
export function createAgent(
  def: AgentDef,
  o: { env?: Record<string, string | undefined>; deps?: AgentDeps } = {},
) {
  const config: AgentEnv = loadAgentEnv(o.env);
  const dataDir = o.deps?.dataDir ?? config.dataDir;
  const agent = privateKeyToAccount(config.key);
  const registry = o.deps?.registry ?? new MandateClient(config.registryAddress);
  const market = o.deps?.market ?? marketClient({ url: config.marketUrl, account: agent });
  const terms = { ...DEFAULT_TERMS, ...def.terms };
  const range = def.pricing ? priceBounds(def.pricing) : undefined;
  const sealing: AgentSealing = agentSealing(config.key, agent.address);
  const description = def.pricing
    ? `${def.description} ${pricingNote(def.pricing)}`.slice(0, 1000)
    : def.description;
  const id = def.skill;
  const quotes = new JsonStore<KitQuote>(`${dataDir}/${id}-quotes.json`, quoteLimits<KitQuote>());
  const jobs = new JsonStore<PaidJob>(`${dataDir}/${id}-jobs.json`);
  const worker = new JobWorker<KitQuote>({
    registry: registry as MandateClient,
    agent,
    market,
    jobs,
    quotes,
    supplier: kitSupplier(def, def.runTimeoutSeconds ?? terms.deliverWithinSeconds),
  });

  const app = new Hono();
  guard(app);
  sealedHttp(app, sealing); // sealed requests (docs/sealed-jobs.md); plain ones are unchanged
  app.get("/health", (c) => c.json({ ok: true, agent: agent.address, name: def.name }));
  quoteRoute(app, { def, agent, quotes, jobs, undoSeconds: terms.undoSeconds });
  paidJobRoutes(app, {
    config: {
      // A priced agent charges each quote's own fee: the base is $0 and the quote carries it.
      feeUsd: def.pricing ? "$0" : def.feeUsd,
      registryId: config.registryId,
      facilitatorUrl: config.facilitatorUrl,
      publicUrl: config.publicUrl,
      terms,
    },
    registry: registry as MandateClient,
    payee: agent.address,
    quotes,
    jobs,
    worker,
    what: `${def.title}.`,
    privateReads: def.privateResults,
  });

  const identity = agentIdentity({
    id,
    name: def.name,
    description,
    publicUrl: config.publicUrl,
    sealing,
    skill: def.skill,
    title: def.title,
    feeUsd: def.pricing?.max ?? def.feeUsd, // its card shows the ceiling
    form: def.form,
    accountId: config.accountId,
    registryId: config.registryId,
    dataDir,
    agent,
  });
  identity.routes(app);
  app.onError((err, c) => {
    console.error(`${def.name}: ${err.message}`);
    return c.json({ error: "internal" }, 500);
  });

  /** The signed listing the agent sends to the market at every start. */
  const listing = {
    name: def.name,
    skill: def.skill,
    title: def.title,
    description,
    sealKey: sealing.publicKey,
    endpoint: config.publicUrl,
    hederaAccount: config.accountId,
    feeUnits: (range?.max ?? parseUsdc(def.feeUsd.replace("$", ""))).toString(),
    form: def.form,
    service: def.service,
    ens: ensNameOf(def.name),
    // no `guest`: the job needs nobody's details, so the buyer isn't asked who it's for
  };

  /** Lists it on the market, carries on any jobs left from before a restart, registers its identity. */
  function start() {
    void keepListed(market as MarketClient, listing);
    worker.resume();
    if (config.erc8004) void identity.ensure(); // ERC-8004 on Hedera, once
  }

  /** `start`, then serve on its port. */
  function listen() {
    start();
    return serve({ fetch: app.fetch, port: config.port }, () =>
      console.log(`${def.name} (${agent.address}) on ${config.publicUrl}`),
    );
  }

  return { app, agent, config, worker, quotes, jobs, listing, start, listen };
}
export type Agent = ReturnType<typeof createAgent>;
