import { Hono } from "hono";
import { z } from "zod";
import { currentUser } from "../../auth/current";
import type { Db } from "../../db/client";
import type { OpenLoop } from "../../db/schema";
import type { LoopStore } from "../loops/store";

export const loopView = (l: OpenLoop) => ({
  id: l.id,
  kind: l.kind,
  title: l.title,
  detail: l.detail,
  status: l.status,
  dueAt: l.dueAt,
  nextCheckAt: l.nextCheckAt,
  rrule: l.rrule,
  chatId: l.chatId,
  createdAt: l.createdAt,
});

const Action = z.object({
  action: z.enum(["done", "snooze", "cancel"]),
  until: z.iso.datetime({ offset: true }).optional(),
});

/** The person's open loops (reminders, watches, things left open), and the one-tap controls. */
export function loopRoutes(db: Db, loops: LoopStore) {
  const app = new Hono();

  app.get("/loops", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    return c.json({ loops: (await loops.list(user.id)).map(loopView) });
  });

  app.patch("/loops/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const body = Action.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    const id = c.req.param("id");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return c.json({ error: "not_found" }, 404);
    const done = await loops.update(
      user.id,
      id,
      body.data.action,
      body.data.until ? new Date(body.data.until) : null,
    );
    return "error" in done ? c.json({ error: "not_found" }, 404) : c.json(loopView(done));
  });

  return app;
}
