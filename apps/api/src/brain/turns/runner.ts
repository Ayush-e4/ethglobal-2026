import { randomUUID } from "node:crypto";
import type { Card, ConciergeEvent } from "@app/shared";
import { sql } from "drizzle-orm";
import { chatStore } from "../../chats/store";
import type { Db } from "../../db/client";
import type { Concierge, ConciergeReply } from "../types";
import { turnEvent, turnLog } from "./log";
import { type ChatQueue, memoryQueue, type OnMove } from "./queue";
import {
  ERROR_MESSAGE,
  type FinalState,
  isFinal,
  NOT_ANSWERED,
  SORRY,
  STOPPED,
  TURN_LIMITS,
  type Turn,
  type TurnLimits,
  type TurnOutcome,
  type TurnRequest,
  type TurnState,
  type TurnView,
} from "./types";

/**
 * Runs every chat reply as a turn (docs/chat-protocol.md): one at a time per chat, the rest
 * queued in order, each with an event log clients can follow and resume. Web and Telegram (and
 * anything else that starts a reply) go through the one runner, so they share each chat's queue.
 */
export interface TurnRunner {
  /** Saves the message and queues its turn, or finds the turn this `clientId` already started. */
  submit(req: TurnRequest): Promise<{ turn: Turn; attached: boolean }>;
  get(chatId: string, turnId: string): Turn | undefined;
  /** Queued, running, and those that ended in the last 10 minutes, oldest first. */
  list(chatId: string): TurnView[];
  /**
   * Stops a turn: a queued one at once; a running one at its next safe point (never in the
   * middle of a payment). Its state after a short wait, or undefined if there's no such turn.
   */
  stop(chatId: string, turnId: string): Promise<TurnState | undefined>;
}

export interface TurnRunnerDeps {
  db: Db;
  concierge: Concierge;
  queue?: (onMove: OnMove) => ChatQueue; // default: in this process
  limits?: Partial<TurnLimits>;
  now?: () => number;
  log?: (line: string) => void;
}

interface Rec extends Turn {
  messageId?: string;
  state: TurnState;
  position?: number;
  req: TurnRequest;
  abort: AbortController; // fired by stop, never by a reader leaving
  text: string; // what the concierge has written so far
  cards: Card[];
  runIds: string[]; // background tasks it started
  endedAt?: number;
  settle: (o: TurnOutcome) => void;
}

export function turnRunner(d: TurnRunnerDeps): TurnRunner {
  const store = chatStore(d.db);
  const limits = { ...TURN_LIMITS, ...d.limits };
  const now = d.now ?? Date.now;
  const log = d.log ?? ((line: string) => console.error(line));
  const turns = new Map<string, Rec>(); // in the order they came
  const byClient = new Map<string, string>(); // `${chatId}:${clientId}` → turn id
  const clientKey = (chatId: string, clientId?: string) =>
    clientId ? `${chatId}:${clientId}` : undefined;
  const announce = (t: Rec) => t.log.append(turnEvent(t));

  const queue = (d.queue ?? memoryQueue)((_chatId, waiting) => {
    waiting.forEach((id, i) => {
      const t = turns.get(id);
      if (t?.state !== "queued" || t.position === i + 1) return;
      t.position = i + 1;
      announce(t);
    });
  });

  // The answer goes right after its question when later questions wait in the queue, so the
  // chat (and the model's replay of it) reads question, answer, question, answer.
  const at = (t: Rec) =>
    t.messageId
      ? sql`coalesce((select m.created_at + interval '1 microsecond' from messages m
          where m.id = ${t.messageId} and exists (select 1 from messages l where
          l.chat_id = m.chat_id and l.role = 'user' and l.created_at > m.created_at)), now())`
      : undefined;

  // What the concierge says while it runs: logged, and the text and cards kept too, to save
  // what was written if it's stopped. The runner alone says `turn` and `done`.
  const record = (t: Rec, e: ConciergeEvent) => {
    if (t.state !== "running" || e.type === "turn" || e.type === "done") return;
    if (e.type === "text") t.text += e.delta;
    if (e.type === "card") t.cards.push(e.card);
    if (e.type === "run" && !t.runIds.includes(e.id)) t.runIds.push(e.id);
    t.log.append(e);
  };

  function end(t: Rec, state: FinalState, o: { reply?: ConciergeReply; messageId?: string } = {}) {
    if (isFinal(t.state)) return;
    const watched = t.log.watchers > 0;
    if (o.messageId && state !== "error") t.log.append({ type: "done", messageId: o.messageId });
    t.state = state;
    t.position = undefined;
    t.endedAt = now();
    announce(t);
    t.settle({ state, ...o, watched });
  }

  /** A turn that crashed: an apology in the chat (as before), `error`, then `turn: error`. */
  async function fail(t: Rec, err: unknown) {
    const why = err instanceof Error ? err.message : String(err);
    log(`turn ${t.id.slice(0, 8)} in chat ${t.chatId.slice(0, 8)}: ${why.slice(0, 200)}`);
    const note = t.messageId
      ? await store.add(t.chatId, "assistant", SORRY, [], at(t)).catch(() => null)
      : null;
    t.log.append({ type: "error", message: ERROR_MESSAGE });
    end(t, "error", { messageId: note?.id });
  }

  /** Stopped before it began: the question stays, with a short note that it wasn't answered. */
  async function unanswered(t: Rec) {
    try {
      const note = await store.add(t.chatId, "assistant", NOT_ANSWERED, [], at(t));
      t.log.append({ type: "text", delta: NOT_ANSWERED });
      end(t, "stopped", { reply: { text: NOT_ANSWERED, cards: [] }, messageId: note.id });
    } catch (err) {
      await fail(t, err);
    }
  }

  /** Stopped mid-way and the concierge threw: what it wrote, its cards and tasks, "(stopped)". */
  function partial(t: Rec): ConciergeReply {
    record(t, { type: "text", delta: t.text.trim() ? `\n\n${STOPPED}` : STOPPED });
    return { text: t.text.trim(), cards: t.cards, userMessageId: t.messageId, runIds: t.runIds };
  }

  async function run(t: Rec): Promise<void> {
    if (t.state !== "queued") return;
    t.state = "running";
    t.position = undefined;
    announce(t);
    // Whoever started it begins following before anything else happens.
    await new Promise((r) => setImmediate(r));
    if (t.abort.signal.aborted) return unanswered(t);
    let reply: ConciergeReply;
    let stopped = false;
    // A turn that runs too long is stopped like a Stop press (a payment still finishes); if it
    // still hasn't returned a minute later, what it wrote is saved and the chat's queue moves on.
    const soft = setTimeout(() => t.abort.abort(), limits.maxTurnMs);
    let hard: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      const giveUp = limits.maxTurnMs + limits.stopGraceMs;
      hard = setTimeout(() => reject(new Error("the reply took too long")), giveUp);
    });
    try {
      // The signal is fired by stop (or the time limit): the model loop stops at its next safe
      // point and never cuts a payment short. A reader leaving doesn't stop a turn.
      reply = await Promise.race([
        d.concierge({
          context: { user: t.req.user, chatId: t.chatId },
          text: t.req.text,
          images: t.req.images,
          files: t.req.files,
          ...(t.req.mcpApproval ? { mcpApproval: t.req.mcpApproval } : {}),
          ...(t.req.standingOrder ? { standingOrder: t.req.standingOrder } : {}),
          messageId: t.messageId,
          // A turn the time limit gave up on may still emit: those events go nowhere.
          emit: (e) => {
            if (t.endedAt === undefined) record(t, e);
          },
          signal: t.abort.signal,
        }),
        tooLong,
      ]);
      stopped = t.abort.signal.aborted;
    } catch (err) {
      if (!t.abort.signal.aborted) return fail(t, err);
      reply = partial(t);
      stopped = true;
    } finally {
      clearTimeout(soft);
      clearTimeout(hard);
    }
    try {
      const saved = await store.saveReply(t.chatId, reply, at(t));
      end(t, stopped ? "stopped" : "done", { reply, messageId: saved.id });
    } catch (err) {
      await fail(t, err);
    }
  }

  /** Finished turns go 10 minutes after they end, or sooner past the caps (oldest first). */
  function sweep() {
    const cutoff = now() - limits.retainMs;
    const ended = [...turns.values()].filter((t) => t.endedAt !== undefined);
    let count = ended.length;
    let bytes = ended.reduce((n, t) => n + t.log.bytes, 0);
    for (const t of ended) {
      const fresh = (t.endedAt ?? 0) > cutoff;
      if (fresh && count <= limits.maxEnded && bytes <= limits.maxEndedBytes) continue;
      turns.delete(t.id);
      const key = clientKey(t.chatId, t.req.clientId);
      if (key && byClient.get(key) === t.id) byClient.delete(key);
      count--;
      bytes -= t.log.bytes;
    }
  }

  return {
    async submit(req) {
      sweep();
      const key = clientKey(req.chatId, req.clientId);
      const known = key ? turns.get(byClient.get(key) ?? "") : undefined;
      if (known) return { turn: known, attached: true };
      let settle: (o: TurnOutcome) => void = () => {};
      const finished = new Promise<TurnOutcome>((resolve) => {
        settle = resolve;
      });
      const t: Rec = {
        id: randomUUID(),
        chatId: req.chatId,
        state: "queued",
        log: turnLog(limits.logEvents, limits.logBytes),
        finished,
        settle,
        req,
        abort: new AbortController(),
        text: "",
        cards: [],
        runIds: [],
      };
      // Known before the message is saved, so a retry racing this one attaches to it.
      turns.set(t.id, t);
      if (key) byClient.set(key, t.id);
      try {
        t.messageId = (await req.save()).id;
      } catch (err) {
        turns.delete(t.id);
        if (key) byClient.delete(key);
        t.log.append({ type: "error", message: ERROR_MESSAGE });
        end(t, "error"); // a retry that attached meanwhile hears it
        throw err;
      }
      const place = queue.join(t.chatId, t.id, () => run(t));
      if (place > 0) {
        t.position = place;
        announce(t);
      }
      return { turn: t, attached: false };
    },

    get(chatId, turnId) {
      sweep();
      const t = turns.get(turnId);
      return t?.chatId === chatId ? t : undefined;
    },

    list(chatId) {
      sweep();
      return [...turns.values()]
        .filter((t) => t.chatId === chatId && t.messageId)
        .map((t) => ({
          id: t.id,
          messageId: t.messageId ?? "",
          state: t.state,
          ...(t.state === "queued" && t.position ? { position: t.position } : {}),
          lastSeq: t.log.lastSeq,
        }));
    },

    async stop(chatId, turnId) {
      const t = turns.get(turnId);
      if (!t || t.chatId !== chatId) return undefined;
      if (isFinal(t.state)) return t.state;
      if (t.state === "queued" && queue.leave(chatId, t.id)) {
        await unanswered(t);
        return t.state;
      }
      t.abort.abort();
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        t.finished,
        new Promise((r) => {
          timer = setTimeout(r, limits.stopWaitMs);
        }),
      ]);
      clearTimeout(timer);
      return t.state;
    },
  };
}
