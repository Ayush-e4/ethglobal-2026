import type { LiveEvent, LiveKind } from "@app/shared";
import { conversationEvents } from "./conversation";
import { hireEvents } from "./hires";
import { marketEvents } from "./market";
import { runEvent } from "./runs";
import { subHireEvents } from "./subhires";
import type { LiveCtx, LiveSource } from "./types";

/**
 * Every source of a chat's events. A new kind of thing (Scout's books, a browser agent's steps)
 * joins the live view by adding its source here (or passing `extra` to `chatLive`): return
 * `LiveEvent`s with stable ids and the view draws them.
 */
export const CHAT_SOURCES: LiveSource[] = [
  conversationEvents,
  marketEvents,
  hireEvents,
  subHireEvents,
  runEvent,
];

/** Same time? The earlier step of the story first. */
const RANK: LiveKind[] = [
  "asked",
  "tool",
  "quote",
  "lookup",
  "hire",
  "escrow",
  "undo_window",
  "undone",
  "subhire",
  "approval",
  "delivered",
  "review_window",
  "payout_scheduled",
  "payout_paid",
  "refund",
  "dispute",
  "rating",
  "run",
];

/** The chat's whole story in time order. A source that breaks leaves a gap, never a blank view. */
export async function chatLive(
  ctx: LiveCtx,
  extra: LiveSource[] = [],
  log: (line: string) => void = (l) => console.error(l),
): Promise<LiveEvent[]> {
  const parts = await Promise.all(
    [...CHAT_SOURCES, ...extra].map((source) =>
      source(ctx).catch((err) => {
        log(`live ${ctx.chatId.slice(0, 8)}: a source failed: ${String(err).slice(0, 160)}`);
        return [] as LiveEvent[];
      }),
    ),
  );
  const byId = new Map<string, LiveEvent>();
  for (const e of parts.flat()) byId.set(e.id, e);
  return [...byId.values()]
    .map((e, i) => ({ e, i, t: Date.parse(e.at) }))
    .sort((a, b) => a.t - b.t || RANK.indexOf(a.e.kind) - RANK.indexOf(b.e.kind) || a.i - b.i)
    .map((x) => x.e);
}
