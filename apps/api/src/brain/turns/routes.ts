import { type Context, Hono } from "hono";
import { currentUser } from "../../auth/current";
import { chatStore } from "../../chats/store";
import type { Db } from "../../db/client";
import type { TurnRunner } from "./runner";
import { resumeFrom, streamTurn } from "./sse";

/**
 * A chat's turns (docs/chat-protocol.md), for its signed-in owner only (401 signed out, 404 not
 * theirs or gone):
 * - GET /chats/:id/turns: queued, running, and those that ended in the last 10 minutes.
 * - GET /chats/:id/turns/:turnId/events?after=N (or Last-Event-ID): its events after N, then
 *   live until it ends (SSE). A turn that ended over 10 minutes ago is gone: read the chat.
 * - POST /chats/:id/turns/:turnId/stop: stops it; `{ state }`.
 */
export function turnRoutes(db: Db, turns: TurnRunner) {
  const store = chatStore(db);
  const app = new Hono();

  const chatOf = async (c: Context) => {
    const user = await currentUser(db, c);
    if (!user) return { error: c.json({ error: "signed_out" }, 401) };
    const chat = await store.get(user.id, c.req.param("id") ?? "");
    if (!chat) return { error: c.json({ error: "not_found" }, 404) };
    return { chat };
  };

  app.get("/chats/:id/turns", async (c) => {
    const { chat, error } = await chatOf(c);
    if (!chat) return error;
    return c.json({ turns: turns.list(chat.id) });
  });

  app.get("/chats/:id/turns/:turnId/events", async (c) => {
    const { chat, error } = await chatOf(c);
    if (!chat) return error;
    const turn = turns.get(chat.id, c.req.param("turnId"));
    if (!turn) return c.json({ error: "not_found" }, 404);
    return streamTurn(c, turn, resumeFrom(c));
  });

  app.post("/chats/:id/turns/:turnId/stop", async (c) => {
    const { chat, error } = await chatOf(c);
    if (!chat) return error;
    const state = await turns.stop(chat.id, c.req.param("turnId"));
    if (!state) return c.json({ error: "not_found" }, 404);
    return c.json({ state });
  });

  return app;
}
