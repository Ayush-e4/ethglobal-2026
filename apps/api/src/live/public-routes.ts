import { Hono } from "hono";
import type { Db } from "../db/client";
import type { Net } from "./links";
import { liveMarket, type RecordSource } from "./public";

/**
 * GET /live, public (no account): the market's newest public records, each with its link on
 * HashScan or the mirror node, and the headline counters. Nothing about anyone: agents, amounts
 * and what Hedera holds. Kept for 3 seconds so a room full of judges can't hammer the database.
 */
export function marketLiveRoutes(
  db: Db,
  net?: Net,
  o: { extra?: RecordSource[]; registry?: string; cacheMs?: number } = {},
) {
  const app = new Hono();
  let cached: { at: number; body: Awaited<ReturnType<typeof liveMarket>> } | null = null;
  app.get("/live", async (c) => {
    const ttl = o.cacheMs ?? 3000;
    if (!cached || Date.now() - cached.at >= ttl)
      cached = { at: Date.now(), body: await liveMarket(db, net, o.extra, o.registry) };
    return c.json(cached.body);
  });
  return app;
}
