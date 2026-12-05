import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { currentUser } from "../../auth/current";
import type { Db } from "../../db/client";
import { eventsAfter, TERMINAL } from "../runs/events";
import type { RunService } from "../runs/service";

/** Wakes a stream when a run has a new event (Postgres NOTIFY). Optional: polling also works. */
export interface RunBus {
  subscribe(runId: string, onEvent: () => void): Promise<() => void>;
}

/** GET /runs/:id and GET /runs/:id/events (SSE: `id: <seq>`, data {seq,type,payload}). */
export function runRoutes(db: Db, runs: RunService, bus?: RunBus, pollMs = 1000) {
  const app = new Hono();

  app.get("/runs/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const run = await runs.get(user.id, c.req.param("id"));
    if (!run) return c.json({ error: "not_found" }, 404);
    return c.json({
      id: run.id,
      title: run.title,
      status: run.status,
      output: run.output,
      error: run.error,
      stepCount: run.stepCount,
    });
  });

  app.get("/runs/:id/events", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const run = await runs.get(user.id, c.req.param("id"));
    if (!run) return c.json({ error: "not_found" }, 404);
    let last = Number(c.req.header("last-event-id") ?? c.req.query("after") ?? 0) || 0;
    const res = streamSSE(c, async (sse) => {
      let closed = false;
      sse.onAbort(() => {
        closed = true;
      });
      let wake: (() => void) | null = null;
      const off = bus ? await bus.subscribe(run.id, () => wake?.()).catch(() => null) : null;
      try {
        while (!closed) {
          const state = await runs.get(user.id, run.id);
          const fresh = await eventsAfter(db, run.id, last);
          for (const e of fresh) {
            // No `event:` field: the app listens with EventSource.onmessage.
            await sse.writeSSE({
              id: String(e.seq),
              data: JSON.stringify({ seq: e.seq, type: e.type, payload: e.payload }),
            });
            last = e.seq;
          }
          if (fresh.length === 0 && (!state || TERMINAL.includes(state.status))) break;
          if (fresh.length === 0) await sse.write(": ping\n\n");
          await new Promise<void>((resolve) => {
            wake = resolve;
            setTimeout(resolve, pollMs);
          });
        }
      } finally {
        off?.();
      }
    });
    c.header("Cache-Control", "no-cache, no-transform");
    return res;
  });

  return app;
}
