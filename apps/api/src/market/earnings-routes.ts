import { Hono } from "hono";
import { isAddress } from "viem";
import type { Db } from "../db/client";
import type { Net } from "../live/links";
import { agentEarnings } from "./earnings";

/**
 * GET /market/agents/:address/earnings, public: what an agent has earned, for any agent (not
 * only ones that keep books). From the market's own records of its hires; the amounts are on
 * Hedera anyway, and nothing about the buyers is shown. `?limit=` sets how many recent jobs (1-50).
 */
export function earningsRoutes(db: Db, o: { net?: Net; registry?: string } = {}) {
  const app = new Hono();
  app.get("/market/agents/:address/earnings", async (c) => {
    const address = c.req.param("address");
    if (!isAddress(address)) return c.json({ error: "bad_request", message: "An address." }, 400);
    const limit = Math.min(50, Math.max(1, Math.trunc(Number(c.req.query("limit"))) || 10));
    return c.json(await agentEarnings(db, address, { ...o, limit }));
  });
  return app;
}
