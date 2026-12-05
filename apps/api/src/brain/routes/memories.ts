import { Hono } from "hono";
import { z } from "zod";
import { currentUser } from "../../auth/current";
import type { Db } from "../../db/client";
import type { Memory } from "../../db/schema";
import type { MemoryStore } from "../memory/store";

/** What the app sees of a memory (never the embedding). */
export const memoryView = (m: Memory) => ({
  id: m.id,
  kind: m.kind,
  subject: m.subject,
  subjectName: m.subjectName,
  content: m.content,
  tags: m.tags,
  source: m.source,
  status: m.status,
  pinned: m.pinned,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
  lastUsedAt: m.lastUsedAt,
});

const Patch = z.union([
  z.object({ content: z.string().trim().min(1).max(400) }).strict(),
  z.object({ pinned: z.boolean() }).strict(),
  z.object({ status: z.literal("active") }).strict(),
]);

/** The person's memories: list, edit, pin, confirm, delete (soft) and restore. */
export function memoryRoutes(db: Db, memories: MemoryStore) {
  const app = new Hono();

  app.get("/memories", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    return c.json({ memories: (await memories.list(user.id)).map(memoryView) });
  });

  app.patch("/memories/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const body = Patch.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    const id = c.req.param("id");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return c.json({ error: "not_found" }, 404);
    let row: Memory | null = null;
    if ("content" in body.data) {
      const done = await memories.rewrite(user.id, id, body.data.content, {
        actor: "user",
        source: "user_edit",
      });
      row = done?.memory ?? null;
    } else
      row = await memories.patch(
        user.id,
        id,
        "pinned" in body.data ? { pinned: body.data.pinned } : { confirm: true },
      );
    return row ? c.json(memoryView(row)) : c.json({ error: "not_found" }, 404);
  });

  app.delete("/memories/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const id = c.req.param("id");
    const done = /^[0-9a-f-]{36}$/i.test(id) ? await memories.remove(user.id, id, "user") : null;
    return done ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  app.post("/memories/:id/restore", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const id = c.req.param("id");
    const done = /^[0-9a-f-]{36}$/i.test(id) ? await memories.restore(user.id, id, "user") : null;
    return done ? c.json(memoryView(done.memory)) : c.json({ error: "not_found" }, 404);
  });

  return app;
}
