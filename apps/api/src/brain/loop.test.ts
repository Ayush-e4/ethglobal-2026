import type { ConciergeEvent } from "@app/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { chatStore } from "../chats/store";
import { messageItems } from "../db/schema";
import { safeDetail, statusFor } from "./loop/status";
import { cleanSuggestions } from "./loop/tools";
import { call, fail, hang, httpError, reply, say, setupBrain } from "./testkit";
import type { Item } from "./types";

type T = Awaited<ReturnType<typeof setupBrain>>;

/** One user turn, saved the way the route saves it; `onEvent` sees each event as it's emitted. */
async function turn(
  t: T,
  text: string,
  o: { signal?: AbortSignal; onEvent?: (e: ConciergeEvent) => void } = {},
) {
  const store = chatStore(t.db);
  const msg = await store.add(t.chat.id, "user", text);
  const out = await t.brain.assistant({
    context: { user: t.user, chatId: t.chat.id },
    text,
    messageId: msg.id,
    emit: (e) => {
      t.events.push(e);
      o.onEvent?.(e);
    },
    signal: o.signal,
  });
  await store.saveReply(t.chat.id, out);
  return out;
}

const savedItems = async (t: T) =>
  (await t.db.select().from(messageItems).where(eq(messageItems.chatId, t.chat.id))).map(
    (r) => r.item as Item,
  );
const QUOTE = `0x${"ab".repeat(32)}`;
const QUOTE2 = `0x${"cd".repeat(32)}`;
const hired = (key: string) => ({
  id: `hire-${key.slice(2, 6)}`,
  title: "A job",
  feeUnits: 100000n,
  undoUntil: new Date("2026-12-05T10:01:00Z"),
  payTx: "0.0.1@1",
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("thinking and status", () => {
  it("streams the reasoning summary as thinking, and search queries as the status detail", async () => {
    const reasoning = {
      type: "reasoning",
      id: "rs_1",
      summary: [{ type: "summary_text", text: "Comparing two sources" }],
      encrypted_content: "ENC==",
    };
    const search = {
      type: "web_search_call",
      id: "ws_1",
      status: "completed",
      action: { type: "search", query: "bitcoin price today" },
    };
    const t = await setupBrain([reply([reasoning, search, say("About 97k.")])]);
    await turn(t, "what is bitcoin at right now?");
    expect(t.events).toContainEqual({ type: "thinking", delta: "Comparing two sources" });
    expect(t.events).toContainEqual({
      type: "status",
      label: "Searching the web",
      detail: "bitcoin price today",
    });
    // The reasoning item (with its encrypted content) is kept for the next turn's replay.
    expect(await savedItems(t)).toContainEqual(reasoning);
  });

  it("labels function tools with a short, masked detail", () => {
    const name = (s: string) => (s === "uniswap-price" ? "Uniswap Price" : undefined);
    expect(statusFor("find_agents", JSON.stringify({ need: "swap tokens" }))).toEqual({
      label: "Checking the market",
      detail: "swap tokens",
    });
    expect(statusFor("ask_agent", JSON.stringify({ skill: "uniswap-price" }), name)).toEqual({
      label: "Asking Uniswap Price",
      detail: "uniswap-price",
    });
    // Never what's being saved, never a secret.
    expect(statusFor("memory_save", JSON.stringify({ content: "PIN is 1234" }))).toEqual({
      label: "Saving that",
    });
    expect(safeDetail("card 4111 1111 1111 1111 and me@x.com on 2026-12-05")).toBe(
      "card … and … on 2026-12-05",
    );
    expect(safeDetail("x".repeat(200))?.length).toBeLessThanOrEqual(80);
  });
});

describe("parallel tools", () => {
  it("runs read-only calls together, money calls alone and in order, outputs in model order", async () => {
    let active = 0;
    let most = 0;
    const log: string[] = [];
    const search = async (need?: string) => {
      active++;
      most = Math.max(most, active);
      log.push(`find ${need}`);
      await wait(15);
      active--;
      return { agents: [], matched: true, total: 0 };
    };
    const hire = async (_u: unknown, _c: string, key: string) => {
      log.push(`hire ${key.slice(2, 4)} start`);
      await wait(15);
      log.push(`hire ${key.slice(2, 4)} end`);
      return hired(key);
    };
    const t = await setupBrain(
      [
        reply([
          call("find_agents", { need: "fix my bike", skill: null, name: null }, "f1"),
          call("find_agents", { need: "paint a wall", skill: null, name: null }, "f2"),
          call("hire", { quote: QUOTE }, "h1"),
          call("hire", { quote: QUOTE2 }, "h2"),
          call("find_agents", { need: "walk the dog", skill: null, name: null }, "f3"),
        ]),
        reply([say("Both hired.")]),
      ],
      { market: { market: { search } as never, hire: hire as never } },
    );
    await turn(t, "hire both of the ones I picked");
    expect(most).toBe(2); // f1 and f2 at the same time
    expect(log.slice(2)).toEqual([
      "hire ab start",
      "hire ab end",
      "hire cd start",
      "hire cd end",
      "find walk the dog",
    ]);
    const outputs = (t.requests[1]?.input ?? []).filter((i) => i.type === "function_call_output");
    expect(outputs.map((o) => o.call_id)).toEqual(["f1", "f2", "h1", "h2", "f3"]);
    expect(
      t.events.filter((e) => e.type === "card").map((e) => e.type === "card" && e.card.type),
    ).toEqual(["hire", "hire"]);
  });
});

describe("stop at a safe point", () => {
  it("while text streams: the stream ends, the partial reply is kept with (stopped)", async () => {
    const t = await setupBrain([hang("The first part")]);
    const stop = new AbortController();
    const out = await turn(t, "write me something long", {
      signal: stop.signal,
      onEvent: (e) => e.type === "text" && stop.abort(),
    });
    expect(out.text).toBe("The first part\n\n(stopped)");
    expect(out.ended).toBe("stopped");
    expect(t.events.at(-1)).toEqual({ type: "text", delta: "\n\n(stopped)" });
    const items = await savedItems(t);
    expect(JSON.stringify(items.at(-1))).toContain("The first part\\n\\n(stopped)");
    expect(t.events.some((e) => e.type === "suggestions")).toBe(false);
  });

  it("during a payment: the hire finishes and is recorded, then the turn stops", async () => {
    const stop = new AbortController();
    let finished = false;
    const hire = async (_u: unknown, _c: string, key: string) => {
      stop.abort(); // Stop pressed while the payment is in flight
      await wait(20);
      finished = true;
      return hired(key);
    };
    const t = await setupBrain(
      [
        reply([
          say("Hiring it now."),
          call("hire", { quote: QUOTE }, "h1"),
          call("list_open_loops", {}, "l1"),
        ]),
        reply([say("never asked")]),
      ],
      { market: { hire: hire as never } },
    );
    const out = await turn(t, "hire the first one", { signal: stop.signal });
    expect(finished).toBe(true);
    expect(t.requests).toHaveLength(1); // no round after the stop
    expect(out.ended).toBe("stopped");
    expect(out.text).toBe("Hiring it now.\n\n(stopped)");
    expect(out.cards.map((c) => c.type)).toEqual(["hire"]);
    const items = await savedItems(t);
    const outputs = items.filter((i) => i.type === "function_call_output");
    expect(outputs.find((o) => o.call_id === "h1")?.output).toContain("hired");
    expect(outputs.find((o) => o.call_id === "l1")?.output).toMatch(/not run/);
    // Every call has its output: the next turn replays cleanly.
    await turn(t, "ok thanks");
    expect(t.requests).toHaveLength(2);
  });

  it("before the turn starts: no model call, just (stopped)", async () => {
    const t = await setupBrain([]);
    const stop = new AbortController();
    stop.abort();
    const out = await turn(t, "anything", { signal: stop.signal });
    expect(out).toMatchObject({ text: "(stopped)", ended: "stopped" });
    expect(t.requests).toHaveLength(0);
  });
});

describe("retries", () => {
  it("retries transient errors (429, 5xx, network) before the first token, up to twice", async () => {
    const network = Object.assign(new Error("fetch failed"), {});
    const t = await setupBrain([fail(httpError(429)), fail(network), reply([say("Here.")])]);
    const out = await turn(t, "hello there friend");
    expect(out.text).toBe("Here.");
    expect(t.requests).toHaveLength(3);
  });

  it("gives up after two retries, and never retries a bad request", async () => {
    const t = await setupBrain([fail(httpError(500)), fail(httpError(503)), fail(httpError(502))]);
    await expect(turn(t, "hello there friend")).rejects.toThrow(/status 502/);
    expect(t.requests).toHaveLength(3);
    const u = await setupBrain([fail(httpError(400))]);
    await expect(turn(u, "hello there friend")).rejects.toThrow(/status 400/);
    expect(u.requests).toHaveLength(1);
  });

  it("after text streamed: no retry; the partial reply is kept with a note", async () => {
    const t = await setupBrain([fail(httpError(503), "Half an answer")]);
    const out = await turn(t, "explain something");
    expect(t.requests).toHaveLength(1);
    expect(out.ended).toBe("error");
    expect(out.text).toMatch(/^Half an answer\n\n\(I couldn't finish/);
  });

  it("never retries after money moved in the turn", async () => {
    const t = await setupBrain(
      [reply([call("hire", { quote: QUOTE }, "h1")]), fail(httpError(429)), reply([say("x")])],
      { market: { hire: (async (_u: unknown, _c: string, k: string) => hired(k)) as never } },
    );
    const out = await turn(t, "hire the first one");
    expect(t.requests).toHaveLength(2);
    expect(out.ended).toBe("error");
    expect(out.cards.map((c) => c.type)).toEqual(["hire"]);
  });
});

describe("suggestions", () => {
  const suggest = (items: string[]) => call("suggest_followups", { items }, "s1");

  it("come with the answer, cleaned, as one event before the turn ends: no extra round", async () => {
    const t = await setupBrain([
      reply([
        say("Sourdough needs a long, cool rise."),
        suggest([
          "Make it shorter",
          "make it shorter",
          "x".repeat(90),
          "What flour works best?",
          "More",
          "Five",
        ]),
      ]),
      reply([say("Shorter.")]),
    ]);
    const out = await turn(t, "how do I make sourdough");
    expect(t.requests).toHaveLength(1);
    expect(out.suggestions).toEqual(["Make it shorter", "What flour works best?", "More"]);
    expect(t.events.at(-1)).toEqual({ type: "suggestions", items: out.suggestions });
    // The call is answered locally, so the next turn replays a valid history.
    const items = await savedItems(t);
    expect(items.find((i) => i.type === "function_call_output")).toMatchObject({ call_id: "s1" });
    await turn(t, "make it shorter");
    expect(t.requests).toHaveLength(2);
  });

  it("without an answer alongside, the loop goes on to get one", async () => {
    const t = await setupBrain([reply([suggest(["Ok"])]), reply([say("The answer.")])]);
    const out = await turn(t, "a question for you");
    expect(t.requests).toHaveLength(2);
    expect(out.text).toBe("The answer.");
  });

  it("are skipped when nothing useful came", () => {
    expect(cleanSuggestions("not json")).toEqual([]);
    expect(cleanSuggestions(JSON.stringify({ items: ["  ", 3] }))).toEqual([]);
  });
});
