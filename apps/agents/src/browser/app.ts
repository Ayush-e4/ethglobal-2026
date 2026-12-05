import { readFileSync } from "node:fs";
import type { MandateClient } from "@app/mandates";
import { approveStepMessage } from "@app/shared";
import { Hono, type MiddlewareHandler } from "hono";
import { streamSSE } from "hono/streaming";
import { type Hex, type LocalAccount, recoverMessageAddress } from "viem";
import { z } from "zod";
import { guard } from "../guard";
import { publicStatus, readAllowed } from "../jobs/read-token";
import { paidJobRoutes } from "../jobs/routes";
import type { PaidJob } from "../jobs/types";
import type { JobWorker } from "../jobs/worker";
import { inputOf, sealedHttp } from "../sealed-http";
import { type AgentSealing, sealedIfAsked } from "../sealing";
import type { JsonStore } from "../store";
import type { Approvals } from "./approvals";
import type { BrowseConfig } from "./config";
import { makeBrowseQuote, toOffer } from "./quotes";
import type { StepLogs } from "./steps";
import type { BrowseQuote, BrowseResult } from "./types";

const Task = z.string().regex(/^[a-z0-9_.-]{1,64}$/);
const Id = /^0x[0-9a-fA-F]{64}$/;

/**
 * Browse's API. GET /quote is free; the paid routes (book, follow, cancel, report) are every
 * agent's. On top: the buyer watches the job (GET /jobs/:id/steps, JSON or a live stream, and
 * each step's small screenshot), reads its result, and answers its questions (POST
 * /jobs/:id/approvals/:approvalId, signed by the buyer, as for cancelling). The watching and the
 * result are private to the buyer: they need the read token /book returned (see docs/browser.md).
 */
export function browseApp(d: {
  config: BrowseConfig;
  registry: MandateClient;
  agent: LocalAccount;
  quotes: JsonStore<BrowseQuote>;
  jobs: JsonStore<PaidJob>;
  results: JsonStore<BrowseResult>;
  worker: JobWorker<BrowseQuote>;
  logs: StepLogs;
  approvals: Approvals;
  allowPrivate?: boolean;
  sealing?: AgentSealing;
}) {
  const app = new Hono();
  guard(app);
  sealedHttp(app, d.sealing);
  app.get("/health", (c) => c.json({ ok: true, agent: d.agent.address, driver: d.config.driver }));

  app.get("/quote", async (c) => {
    const task = Task.safeParse(c.req.query("task"));
    if (!task.success) return c.json({ error: "bad_request", issues: ["task"] }, 400);
    const made = await makeBrowseQuote(
      { agent: d.agent, quotes: d.quotes, config: d.config, allowPrivate: d.allowPrivate },
      { task: task.data, query: inputOf(c) },
    );
    if (!made.ok) return c.json({ error: "bad_request", issues: made.issues }, 400);
    return c.json({ offers: [toOffer(made.quote, d.config.limits)] });
  });

  const readGate: MiddlewareHandler = async (c, next) => {
    const job = d.jobs.get(c.req.param("id") ?? "");
    if (!job) return c.json({ error: "not_found" }, 404);
    if (!readAllowed(job, c.req.header("authorization")))
      return c.json({ error: "read_token_required", ...publicStatus(job) }, 401);
    await next();
  };

  paidJobRoutes(app, {
    ...d,
    payee: d.agent.address,
    what: "Do the browsing task.",
    privateReads: true,
  });

  // What Browse saw and found is the buyer's: its steps, screenshots and answer need the read
  // token /book returned. Anyone else gets how the job stands, never a page, a picture or the answer.
  app.use("/jobs/:id/steps", readGate);
  app.use("/jobs/:id/steps/*", readGate);
  app.use("/jobs/:id/result", readGate);

  // Watch it: the steps so far (JSON), or, asked for a stream, each one as it happens (SSE).
  app.get("/jobs/:id/steps", (c) => {
    const log = d.logs.get(c.req.param("id"));
    if (!log) return c.json({ error: "not_found" }, 404);
    const after = Number(c.req.query("after") ?? c.req.header("last-event-id") ?? 0) || 0;
    const base = `/jobs/${c.req.param("id")}/steps`;
    const shown = (e: { seq: number; shot?: boolean }) => ({
      ...e,
      ...(e.shot && log.shotPath(e.seq) ? { shot: `${base}/${e.seq}/shot` } : { shot: undefined }),
    });
    const waiting = d.approvals.waiting(c.req.param("id").toLowerCase()).map((w) => ({
      id: w.id,
      what: w.what,
      url: w.url,
      expiresAt: w.expiresAt,
      shot: log.shotPath(w.seq) ? `${base}/${w.seq}/shot` : undefined,
    }));
    if (
      !(c.req.header("accept") ?? "").includes("text/event-stream") &&
      c.req.query("stream") !== "1"
    ) {
      const r = log.read(after);
      return c.json({ events: r.events.map(shown), done: r.done, waiting });
    }
    return streamSSE(c, async (stream) => {
      let last = after;
      const send = async (e: { seq: number }) => {
        if (e.seq <= last) return;
        last = e.seq;
        await stream.writeSSE({ id: String(e.seq), data: JSON.stringify(shown(e as never)) });
      };
      const off = log.subscribe((e) => void send(e));
      stream.onAbort(off);
      for (const e of log.read(after).events) await send(e);
      while (!log.isDone() && !stream.aborted) await stream.sleep(500);
      await stream.sleep(200);
      off();
    });
  });

  app.get("/jobs/:id/steps/:seq/shot", (c) => {
    const p = d.logs.get(c.req.param("id"))?.shotPath(Number(c.req.param("seq")));
    if (!p)
      return c.json({ error: "gone", message: "Screenshots are kept for a short while." }, 404);
    return c.body(readFileSync(p), 200, {
      "content-type": "image/jpeg",
      "cache-control": "private, max-age=600",
    });
  });

  app.get("/jobs/:id/result", (c) => {
    const id = c.req.param("id");
    const r = d.results.get(id);
    return r
      ? c.json(sealedIfAsked(d.jobs.get(id), d.agent.address, id, r))
      : c.json({ error: "not_found" }, 404);
  });

  // The buyer answers a question (submit this form? send this message?). Only the buyer can.
  app.post("/jobs/:id/approvals/:approvalId", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({ approve: z.boolean(), signature: z.string().regex(/^0x[0-9a-fA-F]+$/) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success || !Id.test(id)) return c.json({ error: "bad_request" }, 400);
    if (!d.jobs.get(id)) return c.json({ error: "not_found" }, 404);
    const aid = c.req.param("approvalId");
    const signer = await recoverMessageAddress({
      message: approveStepMessage(id, aid, body.data.approve),
      signature: body.data.signature as Hex,
    }).catch(() => null);
    const escrow = await d.registry.getEscrow(id as Hex);
    const mandate = await d.registry.getMandate(escrow.mandateId);
    const buyers = [mandate.owner, mandate.agent].map((a) => a.toLowerCase());
    if (!signer || !buyers.includes(signer.toLowerCase()))
      return c.json({ error: "not_the_buyer" }, 403);
    const ok = d.approvals.answer(id.toLowerCase(), aid, body.data.approve);
    return ok ? c.json({ ok: true }) : c.json({ error: "nothing_waiting" }, 409);
  });

  app.onError((err, c) => {
    console.error(`browse: ${err.message}`);
    return c.json({ error: "internal" }, 500);
  });
  return app;
}
