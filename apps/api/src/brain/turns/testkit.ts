import type { ConciergeEvent } from "@app/shared";
import { vi } from "vitest";
import { createApp } from "../../app";
import { testDb } from "../../test/db";
import type { Concierge, ConciergeInput, ConciergeReply } from "../types";
import { turnRunner } from "./runner";
import type { TurnLimits } from "./types";

/** One call to the fake concierge, driven by the test: say things, then answer or fail. */
export interface Call {
  input: ConciergeInput;
  emit: (e: ConciergeEvent) => void;
  text: (delta: string) => void;
  answer: (reply?: Partial<ConciergeReply>) => void;
  fail: (err: unknown) => void;
}

/** A concierge the test drives step by step, so queueing and timing are exact. */
export function drivenConcierge() {
  const calls: Call[] = [];
  const concierge: Concierge = (input) =>
    new Promise<ConciergeReply>((resolve, reject) => {
      calls.push({
        input,
        emit: input.emit,
        text: (delta) => input.emit({ type: "text", delta }),
        answer: (r = {}) => resolve({ text: "", cards: [], ...r }),
        fail: reject,
      });
    });
  /** The n-th call (0-based), once it has been made. */
  const call = (n: number) =>
    vi.waitFor(
      () => {
        const c = calls[n];
        if (!c) throw new Error(`no call ${n} yet`);
        return c;
      },
      { timeout: 2000, interval: 5 },
    );
  return { concierge, calls, call };
}

export const abortError = () => new DOMException("This operation was aborted", "AbortError");

const ORIGIN = "http://localhost:3000";

/** The app with a driven concierge, a session and a chat. */
export async function turnApp(concierge: Concierge, limits: Partial<TurnLimits> = {}) {
  const db = await testDb();
  const turns = turnRunner({ db, concierge, limits, log: () => {} });
  const app = createApp({
    appOrigin: ORIGIN,
    db,
    auth: {
      site: { rpID: "localhost", origin: ORIGIN, name: "Shikigami" },
      adminUsers: new Set(),
      secureCookies: false,
    },
    concierge,
    turns,
  });
  const signIn = async () =>
    (await app.request("/auth/demo", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] ?? "";
  const call = (path: string, cookie: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: { "Content-Type": "application/json", Cookie: cookie, ...init.headers },
    });
  const newChat = async (cookie: string) =>
    (
      (await (await call("/chats", cookie, { method: "POST", body: "{}" })).json()) as {
        id: string;
      }
    ).id;
  const send = (chatId: string, cookie: string, text: string, extra: object = {}) =>
    call(`/chats/${chatId}/messages`, cookie, {
      method: "POST",
      body: JSON.stringify({ text, ...extra }),
    });
  const saved = async (chatId: string, cookie: string) =>
    (
      (await (await call(`/chats/${chatId}`, cookie)).json()) as {
        messages: { role: string; text: string; cards: { type: string }[] }[];
      }
    ).messages;
  return { db, turns, app, signIn, call, newChat, send, saved };
}

/** One SSE message: its `id`, `event` and parsed `data`. */
export interface Msg {
  id?: number;
  event?: string;
  data: ConciergeEvent & Record<string, unknown>;
}

/** Reads an SSE response message by message (pings skipped). */
export function sse(res: Response) {
  if (!res.body) throw new Error("no stream");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const got: Msg[] = [];
  let buf = "";
  let ended = false;
  const fill = async () => {
    const r = await reader.read();
    if (r.done) {
      ended = true;
      return;
    }
    buf += decoder.decode(r.value, { stream: true });
    for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
      const lines = buf.slice(0, i).split("\n");
      buf = buf.slice(i + 2);
      const field = (k: string) =>
        lines
          .find((l) => l.startsWith(`${k}:`))
          ?.slice(k.length + 1)
          .trim();
      if (field("event") === "ping") continue;
      const id = field("id");
      got.push({
        id: id === undefined ? undefined : Number(id),
        event: field("event"),
        data: JSON.parse(field("data") ?? "null"),
      });
    }
  };
  return {
    /** The next `n` messages. */
    async take(n: number) {
      while (got.length < n && !ended) await fill();
      return got.splice(0, n);
    },
    /** Everything until the stream ends. */
    async rest() {
      while (!ended) await fill();
      return got.splice(0);
    },
    leave: () => reader.cancel().catch(() => {}),
  };
}

export const types = (ms: Msg[]) => ms.map((m) => m.data.type);
