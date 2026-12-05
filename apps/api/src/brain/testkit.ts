import type { ConciergeEvent } from "@app/shared";
import { chats, users } from "../db/schema";
import { testDb } from "../test/db";
import { brainLimits } from "./config";
import { createBrain } from "./index";
import { messageText } from "./items";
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

type Step = LunaResponse | ((req: LunaRequest) => LunaResponse);

/** A scripted model: each request gets the next step. It records every request it was sent. */
export function fakeLuna(steps: Step[] = []) {
  const requests: LunaRequest[] = [];
  const next = (req: LunaRequest) => {
    requests.push(structuredClone(req));
    const s = steps.shift();
    if (!s) throw new Error("the fake model has no more steps");
    return typeof s === "function" ? s(req) : s;
  };
  const luna: Luna = {
    async *stream(req) {
      const response = next(req);
      for (const it of response.output) {
        const text = messageText(it);
        if (text) yield { type: "text", delta: text };
        if (it.type === "web_search_call") yield { type: "search" };
      }
      yield { type: "done", response };
    },
    async complete(req) {
      return next(req);
    },
    async embed(texts) {
      return texts.map(fakeEmbedding);
    },
  };
  return { luna, requests, steps };
}

/** A brain over a real (PGlite) database with a scripted model and an in-memory queue. */
export async function setupBrain(
  steps: Step[] = [],
  opts: { now?: Date; limits?: Partial<ReturnType<typeof brainLimits>> } = {},
) {
  const db = await testDb();
  const model = fakeLuna(steps);
  const q = memoryQueue();
  const hire = async () => {
    throw new Error("hire was called");
  };
  const market = { market: {}, saveQuotes: async () => {}, hire } as never;
  let clock = opts.now ?? new Date("2026-12-05T10:00:00Z");
  const told: { userId: string; chatId: string; text: string }[] = [];
  const brain = createBrain({
    db,
    luna: model.luna,
    queue: q.queue,
    market,
    limits: { ...brainLimits({}), ...opts.limits },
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
