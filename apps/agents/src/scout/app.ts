import type { MandateClient } from "@app/mandates";
import { checkForm } from "@app/shared";
import { Hono } from "hono";
import type { LocalAccount } from "viem";
import { z } from "zod";
import { paidJobRoutes } from "../jobs/routes";
import type { JobWorker } from "../jobs/worker";
import type { JsonStore } from "../store";
import { SCOUT_FORM, type ScoutConfig } from "./config";
import type { Ledger } from "./ledger";
import { type ScoutQuote, scoutQuote, toScoutOffer } from "./supplier";
import { topicUrl } from "./topic";

const Task = z.string().regex(/^[a-z0-9_.-]{1,64}$/);

/**
 * Scout's API. Any agent can hire it directly (docs/scout.md): GET /quote is free, POST /book is
 * paid over x402 into escrow, GET /jobs/:id has the brief once delivered. GET /books is its
 * books as it keeps them (the same lines are on its public HCS topic).
 */
export function scoutApp(d: {
  config: ScoutConfig;
  registry: MandateClient;
  agent: LocalAccount;
  quotes: JsonStore<ScoutQuote>;
  jobs: Parameters<typeof paidJobRoutes>[1]["jobs"];
  worker: JobWorker<ScoutQuote>;
  ledger: Ledger;
}) {
  const app = new Hono();
  app.get("/health", (c) => c.json({ ok: true, agent: d.agent.address }));

  app.get("/quote", async (c) => {
    const task = Task.safeParse(c.req.query("task"));
    const filled = checkForm(SCOUT_FORM, c.req.query());
    if (!task.success || !filled.ok)
      return c.json({ error: "bad_request", issues: filled.ok ? ["task"] : filled.problems }, 400);
    const q = await scoutQuote(
      { agent: d.agent, quotes: d.quotes, feeUsd: d.config.feeUsd },
      { task: task.data, topic: String(filled.values.topic) },
    );
    return c.json({ offers: [toScoutOffer(q)] });
  });

  paidJobRoutes(app, {
    config: { ...d.config, feeUsd: d.config.feeUsd },
    registry: d.registry,
    payee: d.agent.address,
    quotes: d.quotes,
    jobs: d.jobs,
    worker: d.worker,
    what: "Write the quoted research brief.",
  });

  app.get("/books", (c) =>
    c.json({
      agent: d.agent.address,
      account: d.config.accountId,
      topic: d.config.booksTopicId
        ? { id: d.config.booksTopicId, hashscan: topicUrl(d.config.network, d.config.booksTopicId) }
        : null,
      totals: d.ledger.totals(),
      lines: d.ledger.all(),
    }),
  );

  app.onError((err, c) => {
    console.error(`scout: ${err.message}`);
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
