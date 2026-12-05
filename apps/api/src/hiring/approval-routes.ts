import { Hono } from "hono";
import { z } from "zod";
import { currentUser } from "../auth/current";
import { chatStore } from "../chats/store";
import type { Db } from "../db/client";
import { answeredNote, type BrowseApprovals } from "./approvals";
import { imageType, shotHeaders } from "./browse-job";
import { browseShots } from "./browse-shots";
import { HireError } from "./errors";

const Id = z.uuid();
const ApprovalId = z.string().regex(/^[0-9a-f]{12}$/);
const StepNo = z
  .string()
  .regex(/^[1-9]\d{0,5}$/)
  .transform(Number);

/**
 * A browsing agent asks before it submits a form or sends a message (approvals.ts):
 * `GET /chats/:id/approvals` the questions of this chat's browsing hires (newest last; the app
 * shows the `pending` ones), `POST /chats/:id/hires/:hireId/approvals/:approvalId` `{approve}`
 * answers one (signed for the user and sent to the agent), and `.../shot` is the screenshot the
 * agent took when it asked. The chat says what was decided, so the assistant knows too.
 *
 * And what it saw (browse-shots.ts): `GET /chats/:id/hires/:hireId/shots` the newest screenshot
 * while it works (`{latest, done}`; the hire card polls it), `.../shots/:n` step n's picture.
 */
export function approvalRoutes(db: Db, approvals: BrowseApprovals) {
  const store = chatStore(db);
  const shots = browseShots(approvals.jobs);
  const app = new Hono();
  const mine = async (c: Parameters<typeof currentUser>[1]) => {
    const user = await currentUser(db, c);
    if (!user) return { error: c.json({ error: "signed_out" }, 401) } as const;
    const chat = await store.get(user.id, c.req.param("id") ?? "");
    if (!chat) return { error: c.json({ error: "not_found" }, 404) } as const;
    return { chat } as const;
  };

  app.get("/chats/:id/approvals", async (c) => {
    const got = await mine(c);
    if ("error" in got) return got.error;
    return c.json({ approvals: await approvals.forChat(got.chat.id) });
  });

  app.post("/chats/:id/hires/:hireId/approvals/:approvalId", async (c) => {
    const got = await mine(c);
    if ("error" in got) return got.error;
    const ids = {
      hire: Id.safeParse(c.req.param("hireId")),
      approval: ApprovalId.safeParse(c.req.param("approvalId")),
    };
    const body = z.object({ approve: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!ids.hire.success || !ids.approval.success) return c.json({ error: "not_found" }, 404);
    if (!body.success) return c.json({ error: "bad_request", message: "approve or decline" }, 400);
    try {
      const a = await approvals.answer(
        got.chat.id,
        ids.hire.data,
        ids.approval.data,
        body.data.approve,
      );
      await store.add(got.chat.id, "assistant", answeredNote(a, body.data.approve));
      return c.json({ approval: a });
    } catch (err) {
      if (err instanceof HireError)
        return c.json({ error: "cannot_answer", message: err.message }, 409);
      throw err;
    }
  });

  app.get("/chats/:id/hires/:hireId/approvals/:approvalId/shot", async (c) => {
    const got = await mine(c);
    if ("error" in got) return got.error;
    const hireId = Id.safeParse(c.req.param("hireId"));
    const approvalId = ApprovalId.safeParse(c.req.param("approvalId"));
    if (!hireId.success || !approvalId.success) return c.json({ error: "not_found" }, 404);
    const jpeg = await approvals.shot(got.chat.id, hireId.data, approvalId.data);
    if (!jpeg) return c.json({ error: "gone", message: "The screenshot is no longer kept." }, 404);
    return c.body(new Uint8Array(jpeg), 200, shotHeaders(imageType(jpeg) ?? "jpeg"));
  });

  app.get("/chats/:id/hires/:hireId/shots", async (c) => {
    const got = await mine(c);
    if ("error" in got) return got.error;
    const hireId = Id.safeParse(c.req.param("hireId"));
    const now = hireId.success ? await shots.latest(got.chat.id, hireId.data) : null;
    if (!now) return c.json({ error: "not_found" }, 404);
    return c.json(now, 200, { "cache-control": "private, no-store" });
  });

  // A step's screenshot, read with the job's token and passed through: owner only, pictures only.
  app.get("/chats/:id/hires/:hireId/shots/:n", async (c) => {
    const got = await mine(c);
    if ("error" in got) return got.error;
    const hireId = Id.safeParse(c.req.param("hireId"));
    const n = StepNo.safeParse(c.req.param("n"));
    if (!hireId.success || !n.success) return c.json({ error: "not_found" }, 404);
    const shot = await shots.image(got.chat.id, hireId.data, n.data);
    if (!shot) return c.json({ error: "not_found" }, 404);
    if ("image" in shot) return c.body(new Uint8Array(shot.image), 200, shotHeaders(shot.type));
    return shot.error === "gone"
      ? c.json({ error: "gone", message: "The agent no longer keeps this screenshot." }, 410)
      : c.json({ error: "unavailable", message: "Couldn't get the screenshot just now." }, 502);
  });

  return app;
}
