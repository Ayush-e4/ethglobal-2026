import type { LiveEvent } from "@app/shared";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { currentUser } from "../auth/current";
import { chatStore } from "../chats/store";
import type { Db } from "../db/client";
import { chatLive } from "./build";
import { type Net, TESTNET } from "./links";
import type { LiveSource } from "./types";

/**
 * One event stream per chat, the owner's only (401 signed out, 404 not yours).
 *
 * `GET /chats/:id/live` (Server-Sent Events): first `{type:"snapshot", events}` (everything so far,
 * in time order), then `{type:"event", event}` for each event that appears or changes, matched by
 * its `id` (an event still to come is replaced by the real one). `GET /chats/:id/live/snapshot`
 * is the same list as plain JSON.
 */
export function liveRoutes(
  db: Db,
  o: { net?: Net; registry?: string; extra?: LiveSource[]; pollMs?: number; maxMs?: number } = {},
) {
  const app = new Hono();
  const store = chatStore(db);
  const pollMs = o.pollMs ?? 2000;
  const maxMs = o.maxMs ?? 20 * 60_000; // the browser reconnects and gets the snapshot again
  const events = (chatId: string) =>
    chatLive(
      { db, chatId, net: o.net ?? TESTNET, registry: o.registry, now: new Date() },
      o.extra,
    );
  const own = async (c: Parameters<typeof currentUser>[1]) => {
    const user = await currentUser(db, c);
    if (!user) return { error: c.json({ error: "signed_out" }, 401) } as const;
    const chat = await store.get(user.id, c.req.param("id") ?? "");
    if (!chat) return { error: c.json({ error: "not_found" }, 404) } as const;
    return { chat } as const;
  };

  app.get("/chats/:id/live/snapshot", async (c) => {
    const got = await own(c);
    if ("error" in got) return got.error;
    return c.json({ events: await events(got.chat.id) });
  });

  app.get("/chats/:id/live", async (c) => {
    const got = await own(c);
    if ("error" in got) return got.error;
    const chatId = got.chat.id;
    const res = streamSSE(c, async (sse) => {
      let closed = false;
      sse.onAbort(() => {
        closed = true;
      });
      const sent = new Map<string, string>(); // id → what we last sent for it
      const started = Date.now();
      let first = true;
      while (!closed && Date.now() - started < maxMs) {
        const now = await events(chatId).catch(() => null);
        if (now) {
          const fresh: LiveEvent[] = now.filter((e) => sent.get(e.id) !== JSON.stringify(e));
          if (first) {
            await sse.writeSSE({ data: JSON.stringify({ type: "snapshot", events: now }) });
            first = false;
          } else
            for (const event of fresh)
              await sse.writeSSE({ data: JSON.stringify({ type: "event", event }) });
          for (const e of now) sent.set(e.id, JSON.stringify(e));
          if (!fresh.length) await sse.write(": ping\n\n");
        }
        await sse.sleep(pollMs);
      }
    });
    c.header("Cache-Control", "no-cache, no-transform");
    return res;
  });

  return app;
}
