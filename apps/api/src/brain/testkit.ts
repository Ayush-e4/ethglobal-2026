import type { ConciergeEvent } from "@app/shared";
import type { ToolDeps } from "../concierge/tool-types";
import { chats, users } from "../db/schema";
import { testDb } from "../test/db";
import { brainLimits } from "./config";
import { createBrain } from "./index";
import { messageText } from "./items";
import type { McpDeps } from "./mcp/types";
import { memoryQueue } from "./queue";
import type { Item, Luna, LunaRequest, LunaResponse } from "./types";

export const say = (text: string): Item => ({
  type: "message",
  role: "assistant",
  content: [{ type: "output_text", text, annotations: [] }],
});
export const call = (name: string, args: unknown, id = `call_${name}`): Item => ({
  type: "function_call",
  name,
  call_id: id,
  arguments: JSON.stringify(args),
});
export const reply = (
  output: Item[],
  usage = { input_tokens: 100, output_tokens: 20 },
  status = "completed",
): LunaResponse => ({
  output,
  usage,
  status,
});
export const asJson = (value: unknown): LunaResponse => reply([say(JSON.stringify(value))]);

/** A bag-of-words embedding: texts that share words land close together. Deterministic. */
export function fakeEmbedding(text: string): number[] {
  const v = new Array<number>(1536).fill(0);
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let h = 7;
    for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 1536;
    v[h] = (v[h] ?? 0) + 1;
  }
  const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / norm);
}

/** A step that streams `text` and then fails with `error` (a model error mid-stream, or before). */
export const fail = (error: unknown, text = "") => ({ fail: error, text });
/** A step that streams `text`, then hangs until the turn is stopped. */
export const hang = (text = "") => ({ hang: true as const, text });
/** An error the way the OpenAI SDK reports an HTTP status. */
export const httpError = (status: number) =>
  Object.assign(new Error(`status ${status}`), { status });

type Step =
  | LunaResponse
  | ((req: LunaRequest) => LunaResponse | Promise<LunaResponse>)
  | ReturnType<typeof fail>
  | ReturnType<typeof hang>;

const aborted = () => Object.assign(new Error("aborted"), { name: "AbortError" });

/**
 * A scripted model: each request gets the next step. It records every request it was sent. Its
 * stream behaves like luna.ts: reasoning summaries as thinking, searches with their query, code
 * runs, then text; it stops with an error as soon as the turn's signal is aborted.
 */
export function fakeLuna(steps: Step[] = []) {
  const requests: LunaRequest[] = [];
  const next = (req: LunaRequest) => {
    requests.push(structuredClone(req));
    const s = steps.shift();
    if (!s) throw new Error("the fake model has no more steps");
    return s;
  };
  const files = new Map<string, Uint8Array>();
  const luna: Luna = {
    async *stream(req, signal) {
      const s = next(req);
      const check = () => {
        if (signal?.aborted) throw aborted();
      };
      if ("fail" in s || "hang" in s) {
        if (s.text) yield { type: "text", delta: s.text };
        check();
        if ("fail" in s) throw s.fail;
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw aborted();
      }
      const response = typeof s === "function" ? await s(req) : s;
      for (const it of response.output) {
        check();
        if (it.type === "reasoning")
          for (const p of (it.summary as { text?: string }[] | undefined) ?? [])
            if (p.text) yield { type: "thinking", delta: p.text };
        if (it.type === "web_search_call") {
          const a = it.action as { query?: string } | undefined;
          yield { type: "search", detail: a?.query };
        }
        if (it.type === "code_interpreter_call") yield { type: "code" };
        if (it.type === "mcp_call" || it.type === "mcp_list_tools")
          yield {
            type: "mcp",
            server: String(it.server_label),
            tool: it.name as string | undefined,
          };
        const text = messageText(it);
        if (text) yield { type: "text", delta: text };
      }
      check();
      yield { type: "done", response };
    },
    async complete(req) {
      const s = next(req);
      if ("fail" in s) throw s.fail;
      if ("hang" in s) throw new Error("complete() can't hang");
      return typeof s === "function" ? s(req) : s;
    },
    async embed(texts) {
      return texts.map(fakeEmbedding);
    },
    async containerFile(containerId, fileId) {
      return files.get(`${containerId}/${fileId}`)
        ? { bytes: files.get(`${containerId}/${fileId}`) as Uint8Array }
        : null;
    },
  };
  return { luna, requests, steps, files };
}

/** A brain over a real (PGlite) database with a scripted model and an in-memory queue. */
export async function setupBrain(
  steps: Step[] = [],
  opts: {
    now?: Date;
    limits?: Partial<ReturnType<typeof brainLimits>>;
    market?: Partial<ToolDeps>; // e.g. a `hire` or a `market` the test controls
    mcp?: Partial<McpDeps>; // the MCP secret key, and the network the MCP pieces see
  } = {},
) {
  const db = await testDb();
  const model = fakeLuna(steps);
  const q = memoryQueue();
  const hire = async () => {
    throw new Error("hire was called");
  };
  const market = { market: {}, saveQuotes: async () => {}, hire, ...opts.market } as never;
  let clock = opts.now ?? new Date("2026-12-05T10:00:00Z");
  const told: { userId: string; chatId: string; text: string }[] = [];
  const brain = createBrain({
    db,
    luna: model.luna,
    queue: q.queue,
    market,
    limits: { ...brainLimits({}), retryBaseMs: 1, ...opts.limits },
    mcp: { key: null, ...opts.mcp },
    log: () => {},
    now: () => clock,
    notify: async (userId, chatId, text) => {
      told.push({ userId, chatId, text });
      return true;
    },
  });
  await brain.startWorkers();
  const [user] = await db.insert(users).values({ isDemo: true }).returning();
  if (!user) throw new Error("no user");
  const [chat] = await db.insert(chats).values({ userId: user.id, title: "t" }).returning();
  if (!chat) throw new Error("no chat");
  const events: ConciergeEvent[] = [];
  return {
    db,
    ...model,
    ...q,
    brain,
    user,
    chat,
    events,
    told,
    setNow: (d: Date) => {
      clock = d;
    },
  };
}
