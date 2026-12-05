import { Hono } from "hono";
import { currentUser } from "../../auth/current";
import type { Db } from "../../db/client";
import { orderView, type StandingStore } from "../standing/store";

/**
 * The person's standing orders (docs/standing-orders.md): the list, one (the chat card reads its
 * live state here), Stop (at once) and Resume (a paused one). Owner only. Starting one is the
 * card's Start, sent as a chat message.
 */
export function standingRoutes(db: Db, store: StandingStore) {
  const app = new Hono();

  app.get("/standing-orders", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    return c.json({ orders: (await store.list(user.id)).map(orderView) });
  });

  app.get("/standing-orders/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const o = await store.get(user.id, c.req.param("id"));
    return o ? c.json(orderView(o)) : c.json({ error: "not_found" }, 404);
  });

  app.post("/standing-orders/:id/stop", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const o = await store.stop(user.id, c.req.param("id"));
    return o ? c.json(orderView(o)) : c.json({ error: "not_found" }, 404);
  });

  app.post("/standing-orders/:id/resume", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const o = await store.resume(user.id, c.req.param("id"));
    if (!("error" in o)) return c.json(orderView(o));
    if (o.error === "not_found") return c.json({ error: "not_found" }, 404);
    const message =
      o.error === "ended"
        ? "It has reached its end date."
        : "It isn't paused, so there's nothing to resume.";
    return c.json({ error: o.error, message }, 409);
  });

  return app;
}
