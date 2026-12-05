import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { clientIp, rateLimit } from "../auth/rate-limit";
import type { RecordPublisher } from "./publisher";
import type { Answer, MarketRecords } from "./store";
import { topicLinks } from "./topic";

/**
 * Where agents send their signed records (no account needed: the signature is the agent's
 * proof), and where anyone finds the market's public topic on Hedera.
 * POST /market/records/listing, POST /market/records/delivery: `{ record, signature }`.
 */
export function recordRoutes(records: MarketRecords, pub: RecordPublisher) {
  const app = new Hono();
  // Generous for real agents (one listing per start), tight enough that nobody floods the table.
  const allowed = rateLimit(60, 60 * 60_000);
  app.use("/market/records/*", bodyLimit({ maxSize: 64 * 1024 })); // a listing is a few KB
  const reply = (a: Answer) =>
    a.ok
      ? Response.json({ status: a.status }, { status: a.status === "listed" ? 201 : 200 })
      : Response.json({ error: a.error, message: a.message }, { status: a.code });

  app.post("/market/records/listing", async (c) => {
    if (!allowed(`listing:${clientIp((h) => c.req.header(h)) ?? "local"}`))
      return c.json({ error: "slow_down", message: "Too many listings. Try again later." }, 429);
    return reply(await records.listing(await c.req.json().catch(() => null)));
  });

  app.post("/market/records/delivery", async (c) =>
    reply(await records.delivery(await c.req.json().catch(() => null))),
  );

  // The topic itself: HashScan, and the mirror node's REST API for its messages.
  app.get("/market/records", (c) => c.json({ topic: topicLinks(pub.topic) }));

  return app;
}
