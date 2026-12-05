import { type Card, type ChatEvent, foldEvents, readSse, type Turn } from "./sse";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks again every few seconds until `done` says yes or the time is up; returns the last value. */
export async function until<T>(
  get: () => Promise<T>,
  done: (v: T) => boolean,
  timeoutMs: number,
  everyMs = 5000,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  let v = await get();
  while (!done(v) && Date.now() < end) {
    await sleep(everyMs);
    v = await get();
  }
  return v;
}

/** A plain JSON GET with a timeout. Throws with the status on a non-2xx. */
export async function getJson<T = unknown>(url: string, timeoutMs = 20_000): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`GET ${url} answered ${res.status}`);
  return (await res.json()) as T;
}

export interface HireView {
  id: string;
  agentName: string;
  status: string;
  feeUnits: string;
  payTx: string | null;
  bookingRef: string | null;
  note: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  cards: Card[];
}

/** One signed-in session, as the web app has it: an httpOnly cookie from "Try the demo". */
export class Session {
  private cookie = "";
  constructor(readonly base: string) {}

  private headers(json: boolean): Record<string, string> {
    return {
      origin: new URL(this.base).origin,
      ...(json ? { "content-type": "application/json" } : {}),
      ...(this.cookie ? { cookie: this.cookie } : {}),
    };
  }

  async post(path: string, body: unknown = {}, timeoutMs = 30_000): Promise<Response> {
    const res = await fetch(`${this.base}/api${path}`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0] ?? "";
    return res;
  }

  async get<T>(path: string): Promise<T> {
    const res = await fetch(`${this.base}/api${path}`, {
      headers: this.headers(false),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
    return (await res.json()) as T;
  }

  /** "Try the demo": a fresh demo account on the shared test wallet. */
  async demo(): Promise<{ id: string }> {
    const res = await this.post("/auth/demo");
    if (!res.ok) throw new Error(`POST /auth/demo answered ${res.status}`);
    if (!this.cookie) throw new Error("the demo sign-in set no session cookie");
    return (await res.json()) as { id: string };
  }

  async newChat(title: string): Promise<string> {
    const res = await this.post("/chats", { title });
    if (res.status !== 201) throw new Error(`POST /chats answered ${res.status}`);
    return ((await res.json()) as { id: string }).id;
  }

  /** One chat turn, read as the web app reads it: SSE until `done` or `error`. */
  async say(chatId: string, text: string, timeoutMs = 240_000): Promise<Turn> {
    const res = await this.post(`/chats/${chatId}/messages`, { text }, timeoutMs);
    if (!res.ok || !res.body) {
      throw new Error(
        `the message was refused (${res.status}): ${(await res.text()).slice(0, 200)}`,
      );
    }
    const events: ChatEvent[] = [];
    await readSse(res.body, (e) => events.push(e));
    return foldEvents(events);
  }

  hires(chatId: string): Promise<HireView[]> {
    return this.get(`/chats/${chatId}/hires`);
  }

  async messages(chatId: string): Promise<ChatMessage[]> {
    return (await this.get<{ messages: ChatMessage[] }>(`/chats/${chatId}`)).messages;
  }
}
