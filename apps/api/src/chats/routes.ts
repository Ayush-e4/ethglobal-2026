import { type Card, SendMessageSchema } from "@app/shared";
import { Hono } from "hono";
import { currentUser } from "../auth/current";
import { ApprovalExpired, claimApproval } from "../brain/mcp/approvals";
import { claimStanding } from "../brain/standing/answer";
import type { TurnRunner } from "../brain/turns/runner";
import { resumeFrom, streamTurn } from "../brain/turns/sse";
import type { Db } from "../db/client";
import { runViews } from "./runs";
import { chatStore } from "./store";

/** Nudges someone that a slow reply is ready, when they left before it finished (Telegram). */
export type ReplyReady = (
  userId: string,
  chatId: string,
  title: string,
  reply: string,
) => Promise<unknown>;

/**
 * A reply made here, shown wherever else this chat is open (its Telegram chat): true if it was.
 * Then no nudge is needed.
 */
export type MirrorReply = (
  userId: string,
  chatId: string,
  said: string,
  reply: { text: string; cards: Card[] },
) => Promise<boolean>;

/** Only a reply someone waited a while for is worth a nudge. */
export const READY_AFTER_MS = 60_000;

/**
 * POST /chats (start one), GET /chats, GET /chats/:id (with messages),
 * POST /chats/:id/messages: the user's message is saved first and its reply runs as a turn
 * (docs/chat-protocol.md): queued behind the chat's running turn, if any, and streamed as
 * Server-Sent Events (`turn`, text deltas, cards, status, then `done` or `error`). The turns'
 * own routes (list, resume, stop) are in brain/turns/routes.ts.
 */
export function chatRoutes(
  db: Db,
  turns: TurnRunner,
  o: { replyReady?: ReplyReady; readyAfterMs?: number; mirror?: MirrorReply } = {},
) {
  const { replyReady, readyAfterMs = READY_AFTER_MS, mirror } = o;
  const store = chatStore(db);
  const app = new Hono();

  app.post("/chats", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const body = await c.req.json<{ title?: string }>().catch(() => ({}) as { title?: string });
    return c.json(await store.create(user.id, body.title?.trim() || "New chat"), 201);
  });

  app.get("/chats", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    return c.json(await store.list(user.id));
  });

  app.get("/chats/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const chat = await store.get(user.id, c.req.param("id"));
    if (!chat) return c.json({ error: "not_found" }, 404);
    return c.json({
      ...chat,
      messages: await runViews(db, chat.id, await store.messages(chat.id)),
    });
  });

  app.post("/chats/:id/messages", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const chat = await store.get(user.id, c.req.param("id"));
    if (!chat) return c.json({ error: "not_found" }, 404);
    const body = SendMessageSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);

    const { images, files, thumbs, clientId, mcpApproval } = body.data;
    // Approve / Decline on a connected tool's card: only while that reply is the chat's latest
    // (a retry with the same clientId still attaches); the words saved are ours. Start / Not now
    // on a standing order card: only while it waits for an answer.
    const standingOrder = mcpApproval ? undefined : body.data.standingOrder;
    const answer = mcpApproval
      ? await claimApproval(db, user.id, chat.id, mcpApproval)
      : standingOrder
        ? await claimStanding(db, user.id, chat.id, standingOrder)
        : null;
    const text = answer?.text ?? body.data.text;
    const sent = Date.now();
    // The photos' thumbnails stay with the message; the model reads the full ones this turn only.
    // A retry with the same clientId attaches to the turn it started: no second message.
    let submitted: Awaited<ReturnType<TurnRunner["submit"]>>;
    try {
      submitted = await turns.submit({
        user,
        chatId: chat.id,
        text,
        images,
        files,
        clientId,
        ...(mcpApproval ? { mcpApproval } : {}),
        ...(standingOrder ? { standingOrder } : {}),
        save: () =>
          answer?.expired
            ? Promise.reject(new ApprovalExpired())
            : store.add(chat.id, "user", text, thumbs?.length ? [{ type: "photos", thumbs }] : []),
      });
    } catch (err) {
      if (!(err instanceof ApprovalExpired)) throw err;
      return c.json({ error: "approval_expired", message: err.message }, 409);
    } finally {
      answer?.release();
    }
    const { turn, attached } = submitted;
    if (!attached)
      void turn.finished
        .then(async ({ state, reply, watched }) => {
          if (state !== "done" || !reply) return;
          // Nobody following when it was saved (closed the tab, locked the phone), and slow:
          // they're told, unless the reply already showed up in their Telegram chat.
          const nudge = !watched && Date.now() - sent >= readyAfterMs;
          const shown = mirror
            ? await mirror(user.id, chat.id, text, reply).catch(() => false)
            : false;
          if (nudge && !shown) await replyReady?.(user.id, chat.id, chat.title, reply.text);
        })
        .catch(() => {});
    // The turn runs to the end even if this reader leaves (an agent may already be paid); they
    // can resume it (GET /chats/:id/turns/:turnId/events) or read the saved reply.
    return streamTurn(c, turn, resumeFrom(c));
  });

  return app;
}
