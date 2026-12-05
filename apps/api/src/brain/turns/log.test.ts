import { describe, expect, it } from "vitest";
import { chatStore } from "../../chats/store";
import { users } from "../../db/schema";
import { testDb } from "../../test/db";
import type { Concierge } from "../types";
import { turnEvent, turnLog } from "./log";
import { memoryQueue } from "./queue";
import { turnRunner } from "./runner";

const gate = () => {
  let open = () => {};
  const shut = new Promise<void>((r) => {
    open = r;
  });
  return { shut, open };
};

describe("the chat queue (in process)", () => {
  it("one at a time per chat, in order; a failing turn never holds up the next", async () => {
    const moves: [string, string[]][] = [];
    const q = memoryQueue((chatId, waiting) => moves.push([chatId, waiting]));
    const ran: string[] = [];
    const a = gate();
    const first = async () => {
      ran.push("a");
      await a.shut;
    };
    expect(q.join("c1", "a", first)).toBe(0);
    expect(
      q.join("c1", "b", async () => {
        ran.push("b");
        throw new Error("boom");
      }),
    ).toBe(1);
    expect(q.join("c1", "c", async () => void ran.push("c"))).toBe(2);
    expect(q.join("c2", "x", async () => void ran.push("x"))).toBe(0); // its own line
    expect(ran).toEqual(["a", "x"]);
    a.open();
    await expect.poll(() => ran).toEqual(["a", "x", "b", "c"]);
    expect(moves).toEqual([
      ["c1", ["c"]],
      ["c1", []],
    ]);
  });

  it("a waiting turn can leave; a running one can't", () => {
    const moves: string[][] = [];
    const q = memoryQueue((_c, waiting) => moves.push(waiting));
    const never = new Promise<void>(() => {});
    q.join("c", "a", () => never);
    q.join("c", "b", () => never);
    q.join("c", "c", () => never);
    expect(q.leave("c", "a")).toBe(false);
    expect(q.leave("c", "b")).toBe(true);
    expect(q.leave("c", "b")).toBe(false);
    expect(moves).toEqual([["c"]]);
  });
});

describe("the turn log", () => {
  it("numbers events 1..n; a follower gets the backlog then live events, none twice", () => {
    const log = turnLog();
    log.append(turnEvent({ id: "t", state: "running" }));
    log.append({ type: "text", delta: "a" });
    const live: number[] = [];
    const { backlog, stop } = log.follow(1, (e) => live.push(e.seq));
    expect(backlog.map((e) => e.seq)).toEqual([2]);
    expect(log.watchers).toBe(1);
    log.append({ type: "text", delta: "b" });
    stop();
    log.append({ type: "text", delta: "c" });
    expect(live).toEqual([3]);
    expect(log.watchers).toBe(0);
    expect(log.since(2).map((e) => e.json)).toEqual([
      '{"type":"text","delta":"b"}',
      '{"type":"text","delta":"c"}',
    ]);
    expect(log.lastSeq).toBe(4);
  });

  it("stays bounded: the oldest events go first, `turn` events stay", () => {
    const log = turnLog(5, 1_000_000);
    log.append(turnEvent({ id: "t", state: "queued", position: 1 }));
    log.append(turnEvent({ id: "t", state: "running" }));
    for (let i = 0; i < 10; i++) log.append({ type: "text", delta: String(i) });
    expect(log.since(0).map((e) => e.seq)).toEqual([1, 2, 10, 11, 12]);
    expect(log.stateAt(9)?.event).toEqual({ type: "turn", id: "t", state: "running" });
    const bytes = turnLog(100, 120);
    for (let i = 0; i < 10; i++) bytes.append({ type: "text", delta: "x".repeat(20) });
    expect(bytes.bytes).toBeLessThanOrEqual(120);
    expect(bytes.since(0).at(-1)?.seq).toBe(10);
  });
});

describe("finished turns", () => {
  it("are kept 10 minutes, then forgotten (and a clientId with them)", async () => {
    const db = await testDb();
    const [user] = await db.insert(users).values({ isDemo: true }).returning();
    if (!user) throw new Error("no user");
    const store = chatStore(db);
    const chat = await store.create(user.id, "t");
    let clock = 1_000_000;
    const asked: string[] = [];
    const concierge: Concierge = async ({ text }) => {
      asked.push(text);
      return { text: "hello", cards: [] };
    };
    const turns = turnRunner({ db, concierge, now: () => clock, log: () => {} });
    const req = {
      user,
      chatId: chat.id,
      text: "hi",
      clientId: "c1",
      save: () => store.add(chat.id, "user", "hi"),
    };
    const { turn } = await turns.submit(req);
    expect((await turn.finished).state).toBe("done");
    clock += 9 * 60_000;
    expect(turns.get(chat.id, turn.id)?.state).toBe("done");
    expect((await turns.submit(req)).attached).toBe(true);
    clock += 2 * 60_000;
    expect(turns.get(chat.id, turn.id)).toBeUndefined();
    expect(turns.list(chat.id)).toEqual([]);
    const again = await turns.submit(req);
    expect(again.attached).toBe(false);
    await again.turn.finished;
    expect(asked).toEqual(["hi", "hi"]); // the attached retry asked nothing
  });
});
