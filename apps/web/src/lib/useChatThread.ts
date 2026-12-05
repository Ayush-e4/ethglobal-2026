"use client";

import type { Card, McpApproval } from "@app/shared";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, type ChatMessage, type ChatSummary } from "./api";
import { ApiError, friendly } from "./errors";
import type { Attachment } from "./files";
import type { Photo } from "./photos";
import { frameBatcher } from "./smooth";
import { type Outgoing, type StreamEvent, sendMessage, sleep } from "./stream";
import { isBusy, reduce, replyingNow, type ThreadAction, turnIdOf } from "./thread";
import type { Payload, Saved } from "./thread-types";
import { type Outcome, TurnRunner } from "./turn-runner";
import {
  backoff,
  isOpen,
  listTurns,
  newClientId,
  stopTurn,
  type TurnInfo,
  turnEvents,
} from "./turns";
import { usePollAndResume } from "./usePollAndResume";

export const NOT_HERE = "not here"; // the chat was removed, or isn't this account's

const now = () => new Date().toISOString();

/**
 * One chat, live: its saved messages, then every turn it has going, followed to the end through
 * drops, reloads and a locked phone. Sending never waits: during a reply a message queues (on the
 * server; on this device when the server has no queue yet). A running reply can be stopped, a
 * queued message cancelled, a failed one sent again.
 */
export function useChatThread(
  chatId: string,
  {
    onTurnEnd,
    takePending,
  }: { onTurnEnd: () => void; takePending: (chatId: string) => Payload | null },
) {
  const [items, dispatch] = useReducer(reduce, []);
  const [chat, setChat] = useState<ChatSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reconnecting, setReconnecting] = useState<string[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const runner = useRef<TurnRunner | null>(null);
  const payloads = useRef(new Map<string, Payload>());
  const held = useRef<string[]>([]); // sent during a reply, waiting here (a server with no queue)
  const saved = useRef(0); // messages the server has, as of the last load
  const shown = useRef(""); // and their signature: a poll that finds the same changes nothing
  const reconcile = useRef(false); // load the saved conversation once nothing is running
  const failed = useRef(new Set<string>()); // turns that ended in an error: their box stays as is

  // Events reach React once per frame, grouped by turn: one render however fast they stream.
  const batcher = useMemo(
    () =>
      frameBatcher<{ key: string; event: StreamEvent; at: number }>((all) => {
        const actions: Extract<ThreadAction, { type: "events" }>[] = [];
        for (const x of all) {
          const last = actions[actions.length - 1];
          if (last?.key === x.key) last.events.push(x.event);
          else actions.push({ type: "events", key: x.key, events: [x.event], now: x.at });
        }
        dispatch({ type: "batch", actions });
      }),
    [],
  );
  /** Anything else lands after the events already buffered. */
  const act = useCallback(
    (a: ThreadAction) => {
      batcher.flush();
      dispatch(a);
    },
    [batcher],
  );

  const busyNow = () => (runner.current?.size ?? 0) > 0 || held.current.length > 0;
  const outgoing = (key: string): Outgoing => {
    const p: Payload = payloads.current.get(key) ?? { text: "", photos: [], files: [] };
    return { ...p, files: p.files.map((f) => f.file), clientId: key }; // with any mcpApproval
  };
  /** Saved messages on screen now, or once nothing is running (unless they're what's shown). */
  const show = (got: Saved, force = true) => {
    if (!force && sig(got.messages) === shown.current) return;
    if (busyNow()) reconcile.current = true;
    else {
      act({ type: "loaded", messages: got.messages });
      saved.current = got.messages.length;
      shown.current = sig(got.messages);
    }
  };

  // Plain functions over refs, rebuilt each render; the runner, timers and handlers call the
  // latest ones through `live`.
  const ctl = {
    takePending,
    busyNow,
    knownIds: () => new Set(itemsRef.current.map((i) => i.id)),
    async load(force = true): Promise<Saved | null> {
      const got = await api<Saved>(`/chats/${chatId}`).catch(() => null);
      if (got) show(got, force);
      return got;
    },
    /** Follows the chat's open turns we don't follow yet (after a reload, from another device). */
    adopt(turns: TurnInfo[], known: Set<string>, again = true) {
      const r = runner.current;
      if (!r?.allNamed()) return; // a POST hasn't said which turn it started yet: wait
      for (const t of turns) {
        if (!isOpen(t.state) || r.follows(t.id)) continue;
        if (t.messageId && !known.has(t.messageId)) {
          // Its message isn't on screen (sent from Telegram, another tab): load, then follow.
          if (again && !busyNow())
            void ctl.load().then((got) => got && ctl.adopt(turns, ids(got), false));
          return;
        }
        const key = `t-${t.id}`;
        act({ type: "resumed", key, turn: t, at: now() });
        r.attach(key, t.id, 0); // from the start: the reply is rebuilt from its events
      }
    },
    /** Messages held here go once the reply before them is over (or all at once, with a queue). */
    drain() {
      const r = runner.current;
      while (r && held.current.length && (r.mode === "turns" || r.size === 0)) {
        const key = held.current.shift() as string;
        if (r.mode !== "turns") act({ type: "started", key, at: now() });
        void r.send(key, outgoing(key));
      }
    },
    /** An old server's stream dropped: the reply is still being saved, so look for it. */
    async recover() {
      for (const wait of [5_000, 15_000, 30_000, 60_000]) {
        await sleep(wait);
        const got = await api<Saved>(`/chats/${chatId}`).catch(() => null);
        if (got && got.messages.length > saved.current && got.messages.at(-1)?.role !== "user")
          return show(got);
      }
    },
    ended(key: string, o: Outcome) {
      batcher.flush();
      if (o.how === "settled") act({ type: "settled", key, state: o.state });
      else if (o.how === "lost") {
        act({ type: "dropped", key });
        void ctl.recover();
      } else if (o.how === "failed")
        act({ type: "failed", key, message: o.error.message, retryable: o.error.status !== 401 });
      if ((o.how === "done" && !failed.current.delete(key)) || o.how === "settled")
        reconcile.current = true;
      setReconnecting((r) => r.filter((k) => k !== key));
      ctl.drain();
      if (busyNow()) return;
      onTurnEnd(); // the first message names the chat
      if (reconcile.current) {
        reconcile.current = false;
        void ctl.load(); // the saved conversation: real ids, the final text
      }
    },
    send(text: string, photos: Photo[] = [], files: Attachment[] = [], mcpApproval?: McpApproval) {
      const r = runner.current;
      if (!r) return;
      const key = newClientId();
      const queue = !busyNow() ? "none" : r.mode === "turns" ? "server" : "local";
      payloads.current.set(key, { text, photos, files, mcpApproval });
      const cards: Card[] = photos.length
        ? [{ type: "photos", thumbs: photos.map((p) => p.thumb) }]
        : [];
      const names = files.map((f) => f.file.name);
      act({ type: "sent", key, text, cards, files: names, at: now(), queue });
      if (queue === "local") held.current.push(key);
      else void r.send(key, outgoing(key));
    },
    /** Stops the running reply (Esc, or the Stop button). False when there's nothing to stop. */
    stop() {
      const reply = replyingNow(itemsRef.current);
      const key = reply?.key;
      const turnId = key ? turnIdOf(itemsRef.current, key) : undefined;
      if (!key || !turnId || reply.stopping) return false;
      act({ type: "stopping", key, on: true });
      if (!runner.current?.stop(key))
        void stopTurn(chatId, turnId).catch(() => act({ type: "stopping", key, on: false }));
      return true;
    },
    /** Cancels a message waiting for its turn: dropped on the server, or never sent from here. */
    cancel(key: string) {
      const at = held.current.indexOf(key);
      if (at !== -1) {
        held.current.splice(at, 1);
        payloads.current.delete(key);
        return act({ type: "removed", key });
      }
      act({ type: "cancelling", key });
      const turnId = turnIdOf(itemsRef.current, key);
      if (!runner.current?.stop(key) && turnId) void stopTurn(chatId, turnId).catch(() => {});
    },
    /** "Try again": the failed message and its reply go, and the same words (and photos) go again. */
    retry(key: string) {
      const ask = itemsRef.current.find((i) => i.role === "user" && i.key === key);
      const p = payloads.current.get(key) ?? { text: ask?.text ?? "", photos: [], files: [] };
      if (!p.text && !p.photos.length && !p.files.length) return;
      payloads.current.delete(key);
      act({ type: "removed", key });
      ctl.send(p.text, p.photos, p.files, p.mcpApproval);
    },
  };
  const live = useRef(ctl);
  live.current = ctl;
  // Stable handlers for memoised messages and cards.
  const handlers = useMemo(
    () => ({
      send: (t: string, p?: Photo[], f?: Attachment[], a?: McpApproval) =>
        live.current.send(t, p, f, a),
      stop: () => live.current.stop(),
      cancel: (key: string) => live.current.cancel(key),
      retry: (key: string) => live.current.retry(key),
    }),
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: one runner and one load per chat (and per "Try again")
  useEffect(() => {
    void attempt;
    let alive = true;
    const r = new TurnRunner(
      {
        post: (msg, signal) => sendMessage(chatId, msg, signal),
        events: (id, after, signal) => turnEvents(chatId, id, after, signal),
        list: () => listTurns(chatId),
        stop: (id) => stopTurn(chatId, id),
        sleep,
        backoff: (n) => backoff(n),
      },
      {
        frame: (key, f) => {
          if (f.event.type === "error") failed.current.add(key);
          batcher.push({ key, event: f.event, at: Date.now() });
        },
        ended: (key, o) => live.current.ended(key, o),
        reconnecting: (key, on) =>
          setReconnecting((r) =>
            on ? (r.includes(key) ? r : [...r, key]) : r.filter((k) => k !== key),
          ),
        mode: () => live.current.drain(),
        stopFailed: (key) => act({ type: "stopping", key, on: false }),
      },
    );
    runner.current = r;
    Promise.all([api<Saved>(`/chats/${chatId}`), listTurns(chatId).catch(() => undefined)])
      .then(([got, turns]) => {
        if (!alive) return;
        if (turns === null) r.setMode("legacy");
        else if (turns) r.setMode("turns");
        const { messages, ...summary } = got;
        setChat(summary);
        act({ type: "loaded", messages });
        saved.current = messages.length;
        shown.current = sig(messages);
        if (turns) live.current.adopt(turns, ids(got), false);
        const pending = live.current.takePending(chatId);
        if (pending) live.current.send(pending.text, pending.photos, pending.files);
      })
      .catch((err) => {
        if (!alive) return;
        const gone = err instanceof ApiError && (err.status === 404 || err.status === 403);
        setLoadError(gone ? NOT_HERE : friendly(err, "Couldn't open this chat."));
      });
    return () => {
      alive = false;
      r.dispose();
      batcher.dispose();
      held.current = [];
      setReconnecting([]);
    };
  }, [chatId, attempt]);

  usePollAndResume(chatId, runner, live);

  const reply = replyingNow(items);
  return {
    chat,
    items,
    loadError,
    retryLoad: () => {
      setLoadError(null);
      setAttempt((a) => a + 1);
    },
    ...handlers,
    busy: isBusy(items),
    canStop: !!reply?.key && !!turnIdOf(items, reply.key) && !reply.stopping,
    stopping: !!reply?.stopping,
    reconnecting: reconnecting.length > 0,
  };
}

const ids = (got: Saved) => new Set(got.messages.map((m) => m.id));
const sig = (m: ChatMessage[]) => `${m.length}|${m.at(-1)?.id ?? ""}|${m.at(-1)?.text.length ?? 0}`;
