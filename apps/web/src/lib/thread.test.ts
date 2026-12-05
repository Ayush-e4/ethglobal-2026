import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./api";
import type { StreamEvent } from "./stream";
import {
  type ChatItem,
  isBusy,
  reduce,
  replyingNow,
  type ThreadAction,
  waitingAsks,
} from "./thread";

const AT = "2026-12-05T10:00:00.000Z";
const run = (actions: ThreadAction[], from: ChatItem[] = []) => actions.reduce(reduce, from);
const sent = (key: string, queue: "none" | "server" | "local" = "none"): ThreadAction => ({
  type: "sent",
  key,
  text: `ask ${key}`,
  cards: [],
  files: [],
  at: AT,
  queue,
});
const ev = (key: string, ...events: StreamEvent[]): ThreadAction => ({
  type: "events",
  key,
  events,
  now: 1000,
});
const saved = (id: string, role: "user" | "assistant", text: string): ChatMessage => ({
  id,
  role,
  text,
  cards: [],
  createdAt: AT,
});

describe("a reply from its events", () => {
  it("streams text, thinking, status and cards into the reply, then settles on done", () => {
    let items = run([sent("a")]);
    expect(items.map((i) => i.role)).toEqual(["user", "assistant"]);
    expect(replyingNow(items)?.key).toBe("a");
    items = run(
      [
        ev("a", { type: "turn", id: "t1", state: "running" }),
        {
          type: "events",
          key: "a",
          events: [{ type: "thinking", delta: "**Plan**\n" }],
          now: 1000,
        },
        ev("a", { type: "status", label: "Searching the web", detail: "LINK price" }),
        { type: "events", key: "a", events: [{ type: "text", delta: "Hello " }], now: 4000 },
        ev("a", { type: "text", delta: "there " }),
        ev("a", { type: "suggestions", items: ["More", "Less"] }),
        ev("a", { type: "done", messageId: "m2" }),
      ],
      items,
    );
    const reply = items[1];
    expect(reply).toMatchObject({
      id: "m2",
      uid: "r-a", // the React key stays: its cards don't remount when it's saved
      text: "Hello there",
      thinking: "**Plan**\n",
      thinkingFor: 3000,
      streaming: false,
      status: undefined,
      suggestions: ["More", "Less"],
    });
    expect(items[0].send).toMatchObject({ state: "done", turnId: "t1" });
    expect(isBusy(items)).toBe(false);
  });

  it("clears the status when text starts, and keeps the latest one before", () => {
    const items = run([
      sent("a"),
      ev("a", { type: "status", label: "Looking at the market" }),
      ev("a", { type: "status", label: "Searching the web", detail: "q" }),
    ]);
    expect(items[1].status).toEqual({ label: "Searching the web", detail: "q" });
    expect(run([ev("a", { type: "text", delta: "x" })], items)[1].status).toBeUndefined();
  });

  it("shows an error with a way to try again", () => {
    const items = run([sent("a"), ev("a", { type: "error", message: "It broke." })]);
    expect(items[1]).toMatchObject({ error: "It broke.", retryable: true, streaming: false });
    expect(run([{ type: "removed", key: "a" }], items)).toEqual([]);
  });
});

describe("the queue", () => {
  it("shows a message sent during a reply as queued, and its reply right after it once it runs", () => {
    let items = run([sent("a"), ev("a", { type: "text", delta: "first" }), sent("b", "server")]);
    expect(items.map((i) => i.uid)).toEqual(["u-a", "r-a", "u-b"]);
    expect(waitingAsks(items).map((i) => i.key)).toEqual(["b"]);
    items = run([ev("b", { type: "turn", id: "t2", state: "queued", position: 1 })], items);
    expect(items[2].send).toMatchObject({ state: "queued", position: 1, turnId: "t2" });
    // a third message waits behind it
    items = run([sent("c", "server")], items);
    items = run(
      [
        ev("a", { type: "done", messageId: "m1" }),
        ev("b", { type: "turn", id: "t2", state: "running" }),
      ],
      items,
    );
    expect(items.map((i) => i.uid)).toEqual(["u-a", "r-a", "u-b", "r-b", "u-c"]);
    expect(replyingNow(items)?.key).toBe("b");
    expect(items[2].send?.position).toBeUndefined();
  });

  it("marks a cancelled queued message as not answered (no reply)", () => {
    let items = run([sent("a"), sent("b", "server"), { type: "cancelling", key: "b" }]);
    expect(items[2].send?.cancelling).toBe(true);
    items = run([ev("b", { type: "turn", id: "t2", state: "stopped" })], items);
    expect(items[2].send?.state).toBe("stopped");
    expect(items.some((i) => i.role === "assistant" && i.key === "b")).toBe(false);
  });

  it("holds a message here when the server has no queue, then starts it", () => {
    let items = run([sent("a"), sent("b", "local")]);
    expect(items[2].send?.state).toBe("held");
    expect(isBusy(items)).toBe(true);
    items = run(
      [ev("a", { type: "done", messageId: "m1" }), { type: "started", key: "b", at: AT }],
      items,
    );
    expect(items.map((i) => i.uid)).toEqual(["u-a", "r-a", "u-b", "r-b"]);
    expect(items[2].send?.state).toBe("sending");
  });
});

describe("stopping", () => {
  it("settles cleanly with what was written, marked stopped", () => {
    const items = run([
      sent("a"),
      ev("a", { type: "turn", id: "t1", state: "running" }, { type: "text", delta: "Half" }),
      { type: "stopping", key: "a", on: true },
      ev("a", { type: "text", delta: " (stopped)" }, { type: "turn", id: "t1", state: "stopped" }),
    ]);
    expect(items[1]).toMatchObject({
      text: "Half (stopped)",
      streaming: false,
      stopping: false,
      stopped: true,
    });
    expect(isBusy(items)).toBe(false);
  });
});

describe("resume and saved messages", () => {
  it("attaches a running turn to its saved message and rebuilds the reply", () => {
    let items = run([{ type: "loaded", messages: [saved("m1", "user", "hi")] }]);
    items = run(
      [
        {
          type: "resumed",
          key: "t-t1",
          turn: { id: "t1", messageId: "m1", state: "running", lastSeq: 5 },
          at: AT,
        },
        ev("t-t1", { type: "turn", id: "t1", state: "running" }, { type: "text", delta: "Back" }),
      ],
      items,
    );
    expect(items.map((i) => [i.role, i.text])).toEqual([
      ["user", "hi"],
      ["assistant", "Back"],
    ]);
    expect(items[1].streaming).toBe(true);
  });

  it("keeps a saved reply's key and live extras when the conversation reloads", () => {
    const items = run([
      sent("a"),
      ev("a", { type: "text", delta: "Yo" }),
      ev("a", { type: "suggestions", items: ["Next"] }),
      ev("a", { type: "done", messageId: "m2" }),
      { type: "loaded", messages: [saved("m1", "user", "ask a"), saved("m2", "assistant", "Yo")] },
    ]);
    // Same keys: nothing on screen remounts; the ids are the saved ones now.
    expect(items.map((i) => i.uid)).toEqual(["u-a", "r-a"]);
    expect(items.map((i) => i.id)).toEqual(["m1", "m2"]);
    expect(items[1].suggestions).toEqual(["Next"]);
  });

  it("keeps a message that never reached the server (with its Try again) through a reload", () => {
    const items = run([
      sent("a", "server"),
      { type: "failed", key: "a", message: "You're offline.", retryable: true },
      { type: "loaded", messages: [saved("m0", "assistant", "Earlier")] },
    ]);
    expect(items.map((i) => i.uid)).toEqual(["m0", "u-a", "r-a"]);
  });

  it("settles a reply that ended out of sight, and reports a lost one", () => {
    const base = run([sent("a"), ev("a", { type: "text", delta: "x" })]);
    expect(run([{ type: "settled", key: "a", state: "done" }], base)[1].streaming).toBe(false);
    const lost = run([{ type: "dropped", key: "a" }], base);
    expect(lost[1]).toMatchObject({ pendingSave: true, streaming: false });
    expect(isBusy(lost)).toBe(false);
  });

  it("puts a never-sent message's error on its reply", () => {
    const items = run([
      sent("a", "server"),
      { type: "failed", key: "a", message: "You're offline.", retryable: true },
    ]);
    expect(items[1]).toMatchObject({
      role: "assistant",
      error: "You're offline.",
      retryable: true,
    });
    expect(items[0].send?.state).toBe("error");
  });
});

describe("reloading the saved conversation", () => {
  it("keeps each reply under the message it answered, even when the server lists queued messages first", () => {
    const items = run([
      sent("a"),
      sent("b", "server"),
      ev("a", { type: "done", messageId: "ra" }),
      ev("b", { type: "turn", id: "tb", state: "running" }, { type: "done", messageId: "rb" }),
      {
        type: "loaded",
        messages: [
          saved("ma", "user", "ask a"),
          saved("mb", "user", "ask b"),
          saved("ra", "assistant", "A"),
          saved("rb", "assistant", "B"),
        ],
      },
    ]);
    expect(items.map((i) => i.id)).toEqual(["ma", "ra", "mb", "rb"]);
    expect(items.map((i) => i.uid)).toEqual(["u-a", "r-a", "u-b", "r-b"]);
  });

  it("puts a new saved message after the one it followed, and keeps a 'not answered' mark", () => {
    const items = run([
      { type: "loaded", messages: [saved("m1", "user", "hi"), saved("m2", "assistant", "yo")] },
      sent("x", "server"),
      ev("x", { type: "turn", id: "tx", state: "stopped" }),
      {
        type: "loaded",
        messages: [
          saved("m1", "user", "hi"),
          saved("m2", "assistant", "yo"),
          saved("mx", "user", "ask x"),
          saved("m3", "assistant", "A reminder, on its own"),
        ],
      },
    ]);
    expect(items.map((i) => i.id)).toEqual(["m1", "m2", "mx", "m3"]);
    expect(items[2].send?.state).toBe("stopped");
  });
});

describe("a failed reply through a reload", () => {
  it("keeps its error and Try again when the saved conversation has no reply for it", () => {
    const items = run([
      sent("a"),
      ev("a", { type: "error", message: "It broke." }),
      { type: "loaded", messages: [saved("ma", "user", "ask a")] },
    ]);
    expect(items.map((i) => [i.id, i.error])).toEqual([
      ["ma", undefined],
      ["r-a", "It broke."],
    ]);
  });
});
