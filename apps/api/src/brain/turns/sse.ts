import type { Context } from "hono";
import { type SSEMessage, streamSSE } from "hono/streaming";
import { isFinal, type Logged, type Turn } from "./types";

/** Hiring can take a while; a ping every 10 s stops proxies closing a quiet stream. */
export const PING_MS = 10_000;

/** Where a client resumes from: `?after=N` or the `Last-Event-ID` header, whichever is later. */
export function resumeFrom(c: Context): number {
  const n = (v: string | undefined) => {
    const x = Number(v);
    return v && Number.isSafeInteger(x) && x > 0 ? x : 0;
  };
  return Math.max(n(c.req.query("after")), n(c.req.header("Last-Event-ID")));
}

/**
 * Streams a turn's events as Server-Sent Events, each with `id: <seq>`: every logged event after
 * `after`, then live ones until the turn ends. A stream from the start opens with the turn's
 * first `turn` event (seq 1); a resume opens with the `turn` event the client last had, sent
 * with `id: <after>` so its cursor doesn't move. Pings (`event: ping`) carry no id.
 *
 * Leaving only ends the stream, never the turn. Writes go out in order; one to a reader that
 * left is dropped quietly.
 */
export function streamTurn(c: Context, turn: Turn, after = 0) {
  const from = Math.min(after, turn.log.lastSeq);
  const res = streamSSE(c, async (sse) => {
    let writes = Promise.resolve();
    const write = (m: SSEMessage) => {
      writes = writes
        .then(() => (sse.aborted || sse.closed ? undefined : sse.writeSSE(m)))
        .catch(() => {});
    };
    let close = () => {};
    const ended = new Promise<void>((resolve) => {
      close = resolve;
    });
    const send = (e: Logged) => {
      write({ data: e.json, id: String(e.seq) });
      if (e.event.type === "turn" && isFinal(e.event.state)) close();
    };
    // Taken in one step with the backlog, so no event is missed or sent twice.
    const { backlog, stop } = turn.log.follow(from, send);
    const leave = () => {
      stop();
      close();
    };
    sse.onAbort(leave);
    c.req.raw.signal.addEventListener("abort", leave);
    const ping = setInterval(() => write({ data: "{}", event: "ping" }), PING_MS);
    const state = from > 0 ? turn.log.stateAt(from) : undefined;
    if (state) write({ data: state.json, id: String(from) });
    for (const e of backlog) send(e);
    if (isFinal(turn.state)) close(); // its last event was in the backlog: nothing more comes
    try {
      await ended;
    } finally {
      stop();
      clearInterval(ping);
    }
    await writes;
  });
  // no-transform: a proxy (Next's /api rewrite) must not gzip the stream, which holds every
  // event back until the end. Set after streamSSE, which sets its own Cache-Control.
  c.header("Cache-Control", "no-cache, no-transform");
  return res;
}
