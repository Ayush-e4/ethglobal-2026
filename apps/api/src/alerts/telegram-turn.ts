import type { ConciergeEvent } from "@app/shared";
import type { Turn, TurnOutcome } from "../brain/turns/types";
import type { TelegramAlerts } from "./telegram";
import { draftText } from "./telegram-format";

/**
 * Shows a turn in a Telegram chat while it runs, as a draft: "Thinking…" once it starts, then
 * what it's doing, then the text as it's written (at most about once a second). Resolves with
 * how the turn ended; the caller sends the reply for good.
 */
export async function draftTurn(
  t: TelegramAlerts,
  tgChatId: string,
  turn: Turn,
): Promise<TurnOutcome> {
  const draftId = 1 + Math.floor(Math.random() * 2 ** 30);
  const draft = (s: string) =>
    t
      .tg("sendMessageDraft", { chat_id: Number(tgChatId), draft_id: draftId, text: s })
      .catch(() => null);
  let written = "";
  let status = "";
  let last = 0;
  const push = (force = false) => {
    if (!force && Date.now() - last < 900) return;
    last = Date.now();
    void draft(written ? draftText(written) : `⏳ ${status}…`);
  };
  const onEvent = (e: ConciergeEvent) => {
    if (e.type === "turn" && e.state === "running")
      void draft(""); // "Thinking…"
    else if (e.type === "text") {
      written += e.delta;
      push();
    } else if (e.type === "status" && !written) {
      status = e.label;
      push(true);
    }
  };
  const { backlog, stop } = turn.log.follow(0, (e) => onEvent(e.event));
  for (const e of backlog) onEvent(e.event);
  return turn.finished.finally(stop);
}

/**
 * Runs `fn`s one after another per key (each after the last settles, however it settled): what a
 * Telegram chat does before its message joins the queue, so messages queue in the order they came
 * and a first message makes one Shikigami chat, not two.
 */
export function inOrder() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const next = (tails.get(key) ?? Promise.resolve()).then(fn);
    const tail = next.catch(() => {});
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return next;
  };
}
