import type { ChatMessage } from "./api";
import type { StreamEvent } from "./stream";
import type { ChatItem, SendState, ThreadAction } from "./thread-types";
import type { TurnState } from "./turns";

export type { ChatItem, SendState, ThreadAction } from "./thread-types";

/**
 * The conversation on screen, as a pure reducer: saved messages, the messages on their way (sent,
 * queued, held on this device), and the reply being written, built from its turn's events. The
 * chat screen feeds it; tests drive it directly.
 */

type Items = ChatItem[];

export const fromSaved = (m: ChatMessage): ChatItem => ({
  id: m.id,
  uid: m.id,
  role: m.role,
  text: m.text,
  cards: m.cards,
  at: m.createdAt,
  proactive: m.proactive,
  runs: m.runs,
});

const isReply = (i: ChatItem, key: string) => i.role === "assistant" && i.key === key;
const isAsk = (i: ChatItem, key: string) => i.role === "user" && i.key === key;
const finished = (s: SendState) => s === "done" || s === "stopped" || s === "error";

const draft = (key: string, at: string): ChatItem => ({
  id: `r-${key}`,
  uid: `r-${key}`,
  key,
  role: "assistant",
  text: "",
  cards: [],
  at,
  streaming: true,
});

/** The turn's reply, made right after its message if it isn't there yet. */
function ensureReply(items: Items, key: string, at: string): Items {
  if (items.some((i) => isReply(i, key))) return items;
  const ask = items.findIndex((i) => isAsk(i, key));
  if (ask === -1) return [...items, draft(key, at)];
  return [...items.slice(0, ask + 1), draft(key, at), ...items.slice(ask + 1)];
}

const mapWhere = (items: Items, test: (i: ChatItem) => boolean, fn: (i: ChatItem) => ChatItem) =>
  items.some(test) ? items.map((i) => (test(i) ? fn(i) : i)) : items;
const patchReply = (items: Items, key: string, fn: (i: ChatItem) => ChatItem) =>
  mapWhere(items, (i) => isReply(i, key), fn);
const patchAsk = (
  items: Items,
  key: string,
  fn: (s: NonNullable<ChatItem["send"]>) => ChatItem["send"],
) =>
  mapWhere(
    items,
    (i) => isAsk(i, key),
    (i) => ({ ...i, send: fn(i.send ?? { state: "sending" }) }),
  );

/** The reply is over (done, stopped, failed): nothing streams or spins any more. */
const settle = (r: ChatItem, state?: TurnState): ChatItem => ({
  ...r,
  streaming: false,
  stopping: false,
  status: undefined,
  stopped: r.stopped || state === "stopped",
});

function applyEvent(items: Items, key: string, e: StreamEvent, now: number): Items {
  const at = new Date(now).toISOString();
  // Most events add to the reply (made if it isn't there yet: a resumed or just-started turn).
  const grow = (fn: (r: ChatItem) => Partial<ChatItem>) =>
    patchReply(ensureReply(items, key, at), key, (r) => ({ ...r, ...fn(r) }));
  switch (e.type) {
    case "turn": {
      let next = patchAsk(items, key, (s) => ({
        ...s,
        state: finished(s.state) && e.state !== "error" ? s.state : e.state,
        turnId: e.id,
        position: e.state === "queued" ? e.position : undefined,
      }));
      if (e.state === "running") next = ensureReply(next, key, at);
      if (finished(e.state)) next = patchReply(next, key, (r) => settle(r, e.state));
      return next;
    }
    case "text":
      return grow((r) => ({
        text: r.text + e.delta,
        status: undefined,
        thinkingFor:
          r.thinkingFor ?? (r.thinkingFrom !== undefined ? now - r.thinkingFrom : undefined),
      }));
    case "thinking":
      return grow((r) => ({
        thinking: (r.thinking ?? "") + e.delta,
        thinkingFrom: r.thinkingFrom ?? now,
      }));
    case "status":
      return grow(() => ({ status: { label: e.label, detail: e.detail } }));
    case "card":
      return grow((r) => ({ cards: [...r.cards, e.card] }));
    case "memory":
      return grow((r) => ({ memories: [...(r.memories ?? []), e] }));
    case "run":
      return grow((r) => ({
        runs: [
          ...(r.runs ?? []).filter((x) => x.id !== e.id),
          { id: e.id, title: e.title, status: e.status },
        ],
      }));
    case "suggestions":
      return patchReply(items, key, (r) => ({ ...r, suggestions: e.items.slice(0, 3) }));
    case "done": {
      const next = patchAsk(items, key, (s) => ({
        ...s,
        state: finished(s.state) ? s.state : "done",
      }));
      return patchReply(next, key, (r) => ({ ...settle(r), id: e.messageId, text: r.text.trim() }));
    }
    case "error": {
      const next = patchAsk(items, key, (s) => ({ ...s, state: "error" }));
      return patchReply(ensureReply(next, key, at), key, (r) => ({
        ...settle(r),
        error: e.message,
        retryable: true,
      }));
    }
  }
}

/**
 * Saved messages replace what's shown. A reply already on screen keeps its React key and live
 * extras (thinking, suggestions), a message keeps its key, and one that never reached the server
 * stays at the end with its "Try again".
 */
function load(items: Items, messages: ChatMessage[]): Items {
  const before = new Map(items.filter((i) => i.role === "assistant").map((i) => [i.id, i]));
  const unsent = new Set(items.filter((i) => i.send?.unsent).map((i) => i.key));
  const loaded = messages.map((m, n) => {
    const saved = fromSaved(m);
    const mine = items[n];
    if (m.role === "user")
      return mine?.role === "user" && mine.text === m.text && !mine.send?.unsent
        ? { ...saved, uid: mine.uid, key: mine.key }
        : saved;
    const old = before.get(m.id);
    if (!old) return saved;
    const { uid, key, thinking, thinkingFor, suggestions, memories, stopped } = old;
    return { ...saved, uid, key, thinking, thinkingFor, suggestions, memories, stopped };
  });
  return [...loaded, ...items.filter((i) => i.key && unsent.has(i.key))];
}

export function reduce(items: Items, a: ThreadAction): Items {
  switch (a.type) {
    case "batch":
      return a.actions.reduce(reduce, items);
    case "loaded":
      return load(items, a.messages);
    case "sent": {
      const ask: ChatItem = {
        id: `u-${a.key}`,
        uid: `u-${a.key}`,
        key: a.key,
        role: "user",
        text: a.text,
        cards: a.cards,
        files: a.files,
        at: a.at,
        send: { state: a.queue === "none" ? "sending" : a.queue === "local" ? "held" : "queued" },
      };
      return a.queue === "none" ? [...items, ask, draft(a.key, a.at)] : [...items, ask];
    }
    case "started":
      return ensureReply(
        patchAsk(items, a.key, (s) => ({ ...s, state: "sending" })),
        a.key,
        a.at,
      );
    case "events":
      return a.events.reduce((acc, e) => applyEvent(acc, a.key, e, a.now), items);
    case "failed":
      return patchReply(
        ensureReply(
          patchAsk(items, a.key, (s) => ({ ...s, state: "error", unsent: true })),
          a.key,
          new Date().toISOString(),
        ),
        a.key,
        (r) => ({ ...settle(r), error: a.message, retryable: a.retryable }),
      );
    case "dropped": // still being made on the server: this device stops waiting on it
      return patchReply(
        patchAsk(items, a.key, (s) => ({ ...s, state: "running" })),
        a.key,
        (r) => ({ ...settle(r), pendingSave: true }),
      );
    case "removed":
      return items.filter((i) => i.key !== a.key);
    case "cancelling":
      return patchAsk(items, a.key, (s) => ({ ...s, cancelling: true }));
    case "stopping":
      return patchReply(items, a.key, (r) => ({ ...r, stopping: a.on }));
    case "resumed": {
      const { turn } = a;
      const known = items.some((i) => i.key === a.key);
      let next = known
        ? items
        : mapWhere(
            items,
            (i) => i.role === "user" && i.id === turn.messageId && !i.key,
            (i) => ({ ...i, key: a.key }),
          );
      next = patchAsk(next, a.key, (s) => ({
        ...s,
        state: turn.state,
        turnId: turn.id,
        position: turn.state === "queued" ? turn.position : undefined,
      }));
      return turn.state === "running" ? ensureReply(next, a.key, a.at) : next;
    }
    case "settled":
      return patchReply(
        patchAsk(items, a.key, (s) => ({ ...s, state: finished(s.state) ? s.state : a.state })),
        a.key,
        (r) => settle(r, a.state),
      );
  }
}

/** The reply being written now, if any. */
export const replyingNow = (items: Items) =>
  items.find((i) => i.role === "assistant" && i.streaming);

/** Messages still waiting for their reply to start (queued on the server, or held here). */
export const waitingAsks = (items: Items) =>
  items.filter(
    (i) => i.role === "user" && (i.send?.state === "queued" || i.send?.state === "held"),
  );

/** The server's turn for this key, once it has said (the reply can be stopped). */
export const turnIdOf = (items: Items, key: string) =>
  items.find((i) => isAsk(i, key))?.send?.turnId;

/** A reply runs or a message waits: cards are history until it's over. */
export const isBusy = (items: Items) =>
  items.some((i) => i.streaming || i.send?.state === "sending") || waitingAsks(items).length > 0;
