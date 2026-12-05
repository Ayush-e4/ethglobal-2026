import { Hono } from "hono";
import { currentUser } from "../auth/current";
import type { Db } from "../db/client";
import { DealError, type DealService } from "./service";

/**
 * Deal drops: GET /deals (what's on, how many are left, yours), POST /deals/:id/claim (one per
 * Face ID account).
 */
export function dealRoutes(db: Db, deals: DealService) {
  const app = new Hono();
  app.get("/deals", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    return c.json({ drops: await deals.list(user) });
  });
  app.post("/deals/:id/claim", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    try {
      const claim = await deals.claim(user, c.req.param("id"));
      return c.json({ status: claim.status });
    } catch (err) {
      if (err instanceof DealError) return c.json({ error: "refused", message: err.message }, 409);
      throw err;
    }
  });
  return app;
}
