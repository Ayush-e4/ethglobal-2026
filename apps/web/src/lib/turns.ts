import { api } from "./api";
import { ApiError, noAnswer, SIGNED_OUT_EVENT, saying } from "./errors";
import { type Frame, readFrames } from "./stream";

/**
 * The server's turns (docs/chat-protocol.md): one reply to one message, queued behind the chat's
 * running one, with an event log any client can resume from.
 */
export type TurnState = "queued" | "running" | "done" | "stopped" | "error";

export interface TurnInfo {
  id: string;
  messageId: string; // the user message this turn answers
  state: TurnState;
  position?: number; // place in the queue, 1 = next
  lastSeq: number;
}

const STATES: TurnState[] = ["queued", "running", "done", "stopped", "error"];
export const isOpen = (s: TurnState) => s === "queued" || s === "running";

/** One entry of GET /chats/:id/turns, checked by hand: a bad one is skipped, not trusted. */
export function toTurnInfo(v: unknown): TurnInfo | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !STATES.includes(o.state as TurnState)) return null;
  return {
    id: o.id,
    messageId: typeof o.messageId === "string" ? o.messageId : "",
    state: o.state as TurnState,
    position: typeof o.position === "number" ? o.position : undefined,
    lastSeq: typeof o.lastSeq === "number" ? o.lastSeq : 0,
  };
}

/**
 * The chat's queued, running and recently finished turns. Null when this server has no turns
 * yet (an API from before the protocol answers 404): the app then works as it always has.
 */
export async function listTurns(chatId: string): Promise<TurnInfo[] | null> {
  try {
    const got = await api<{ turns?: unknown[] }>(`/chats/${chatId}/turns`);
    return (got.turns ?? []).map(toTurnInfo).filter((t): t is TurnInfo => t !== null);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) return null;
    throw err;
  }
}

/** Stops a running turn at its next safe point, or drops a queued one. Its state after. */
export async function stopTurn(chatId: string, turnId: string): Promise<TurnState | null> {
  const got = await api<{ state?: unknown }>(`/chats/${chatId}/turns/${turnId}/stop`, {
    method: "POST",
  });
  return STATES.includes(got.state as TurnState) ? (got.state as TurnState) : null;
}

/**
 * A turn's events after `after` (the last seq we have), then live until it ends. Throws an
 * ApiError when it can't be opened (404: the log is gone, the turn ended a while ago).
 */
export async function* turnEvents(
  chatId: string,
  turnId: string,
  after: number,
  signal?: AbortSignal,
  doFetch: typeof fetch = (...a) => fetch(...a),
): AsyncGenerator<Frame> {
  const res = await doFetch(`/api/chats/${chatId}/turns/${turnId}/events?after=${after}`, {
    headers: { accept: "text/event-stream", "last-event-id": String(after) },
    credentials: "same-origin",
    cache: "no-store",
    signal,
  }).catch((err) => {
    throw signal?.aborted ? err : noAnswer();
  });
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (res.status === 401 && err.error === "signed_out")
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw new ApiError(res.status, saying(res.status, err), err.error);
  }
  yield* readFrames(res.body);
}

/** Waits before reconnecting a dropped stream: 0.5 s, 1 s, 2 s … up to 15 s, a little jittered. */
export function backoff(attempt: number, random = Math.random) {
  const base = Math.min(15_000, 500 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.85 + random() * 0.3));
}

/**
 * A fresh id for one send (a v4 uuid, as the API expects). `crypto.randomUUID` only exists on
 * https and localhost; a phone testing over the LAN gets the same shape from random bytes.
 */
export function newClientId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
