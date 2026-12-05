import type { MandateClient } from "@app/mandates";
import { Hono } from "hono";
import type { LocalAccount } from "viem";
import { guard } from "../guard";
import { paidJobRoutes } from "../jobs/routes";
import type { PaidJob } from "../jobs/types";
import type { JobWorker } from "../jobs/worker";
import { inputOf, sealedHttp } from "../sealed-http";
import { type AgentSealing, sealedIfAsked } from "../sealing";
import type { JsonStore } from "../store";
import type { SwapChain } from "./chain";
import type { SwapConfig } from "./config";
import { makeSwapQuote, toOffer } from "./quotes";
import type { SwapQuote, SwapResult } from "./types";
import { SEPOLIA } from "./uniswap";

const TASK = /^[a-z0-9_.-]{1,64}$/;

/**
 * Swap's API. GET /quote is free (the Uniswap price now, the floor, the fee); the paid routes
 * (book, follow, cancel, report) are every agent's. On top, GET /jobs/:id/result: the swap's
 * transaction hash and what was received, once it has landed.
 */
export function swapApp(d: {
  config: SwapConfig;
  registry: MandateClient;
  agent: LocalAccount;
  chain: SwapChain;
  quotes: JsonStore<SwapQuote>;
  jobs: JsonStore<PaidJob>;
  results: JsonStore<SwapResult>;
  worker: JobWorker<SwapQuote>;
  sealing?: AgentSealing;
}) {
  const app = new Hono();
  guard(app);
  sealedHttp(app, d.sealing);
  app.get("/health", async (c) =>
    c.json({
      ok: true,
      agent: d.agent.address,
      network: `Ethereum Sepolia (${SEPOLIA.chainId})`,
      ethWei: (await d.chain.balance().catch(() => null))?.toString() ?? null,
    }),
  );

  app.get("/quote", async (c) => {
    const task = c.req.query("task") ?? "";
    if (!TASK.test(task)) return c.json({ error: "bad_request", issues: ["task"] }, 400);
    const made = await makeSwapQuote(
      { agent: d.agent, quotes: d.quotes, chain: d.chain, config: d.config },
      { task, query: inputOf(c) },
    ).catch((e) => {
      console.error(`swap quote: ${e}`);
      return null;
    });
    if (!made)
      return c.json({ error: "unavailable", message: "Ethereum Sepolia isn't answering" }, 503);
    if ("issues" in made) return c.json({ error: "bad_request", issues: made.issues }, 400);
    if ("unavailable" in made)
      return c.json({ error: "unavailable", message: made.unavailable }, 503);
    return c.json({ offers: [toOffer(made.quote)] });
  });

  paidJobRoutes(app, { ...d, payee: d.agent.address, what: "Do the quoted swap on Uniswap." });

  app.get("/jobs/:id/result", (c) => {
    const r = d.results.get(c.req.param("id"));
    if (!r) return c.json({ error: "not_found" }, 404);
    const id = c.req.param("id");
    return c.json(
      sealedIfAsked(d.jobs.get(id), d.agent.address, id, {
        ...r,
        explorer: `${SEPOLIA.explorer}/tx/${r.hash}`,
      }),
    );
  });

  app.onError((err, c) => {
    console.error(`swap: ${err.message}`);
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
