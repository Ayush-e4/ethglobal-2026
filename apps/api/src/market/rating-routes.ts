import { Hono } from "hono";
import { z } from "zod";
import { currentUser } from "../auth/current";
import { chatStore } from "../chats/store";
import type { Db } from "../db/client";
import type { MarketRating } from "../db/schema";
import type { RecordPublisher } from "../records/publisher";
import { type HireRatings, rateable } from "./ratings";

const Rate = z.object({ score: z.number().int().min(1).max(5) });

/**
 * Rating a hire's agent from its card, once the job is done: the account that paid for it, one
 * rating per hire. GET: can it be rated, and its rating. POST `{ score }`: saved at once, then
 * put on the market's public topic on Hedera (the card links to it there once it lands).
 */
export function ratingRoutes(db: Db, ratings: HireRatings, pub: RecordPublisher) {
  const store = chatStore(db);
  const app = new Hono();

  const load = async (userId: string, chatId: string, hireId: string) => {
    const chat = await store.get(userId, chatId).catch(() => null);
    const hire = chat ? await ratings.hireOf(userId, hireId).catch(() => null) : null;
    return hire && hire.chatId === chat?.id ? hire : null;
  };
  const view = (r: MarketRating | null) =>
    r && { score: r.score, record: pub.link(r.hcsSeq, r.hcsTx)?.hashscan ?? null };

  app.get("/chats/:id/hires/:hireId/rating", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const hire = await load(user.id, c.req.param("id"), c.req.param("hireId"));
    if (!hire) return c.json({ error: "not found" }, 404);
    return c.json({
      canRate: rateable(hire) && !!hire.escrowId,
      rating: view(await ratings.mine(hire.id)),
    });
  });

  app.post("/chats/:id/hires/:hireId/rating", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const body = Rate.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "a rating is 1 to 5 stars" }, 400);
    const hire = await load(user.id, c.req.param("id"), c.req.param("hireId"));
    if (!hire) return c.json({ error: "not found" }, 404);
    if (!rateable(hire)) return c.json({ error: "Rate it once the job is done" }, 409);
    const note = await ratings.rate(user.id, hire.id, body.data.score);
    if (note) return c.json({ error: `${note[0]?.toUpperCase()}${note.slice(1)}.` }, 409);
    return c.json({ rating: view(await ratings.mine(hire.id)) });
  });

  return app;
}
