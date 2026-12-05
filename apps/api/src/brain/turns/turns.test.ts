import { describe, expect, it } from "vitest";
import { drivenConcierge, sse, turnApp, types } from "./testkit";

describe("turns: one at a time per chat, the rest queued", () => {
  it("a second message waits (position 1), then runs after the first; the chat reads Q, A, Q, A", async () => {
    const fake = drivenConcierge();
    const { signIn, newChat, send, call, saved } = await turnApp(fake.concierge);
    const me = await signIn();
    const chat = await newChat(me);

    const first = sse(await send(chat, me, "first"));
    const [t1] = await first.take(1);
    expect(t1).toMatchObject({ id: 1, data: { type: "turn", state: "running" } });
    const c1 = await fake.call(0);
    c1.text("One");

    const second = sse(await send(chat, me, "second"));
    const [t2] = await second.take(1);
    expect(t2).toMatchObject({ id: 1, data: { type: "turn", state: "queued", position: 1 } });
    expect(t2?.data.id).not.toBe(t1?.data.id);
    expect(fake.calls).toHaveLength(1); // the second waits its turn

    const list = (await (await call(`/chats/${chat}/turns`, me)).json()) as {
      turns: { id: string; state: string; position?: number; lastSeq: number }[];
    };
    expect(list.turns.map((t) => [t.id, t.state, t.position])).toEqual([
      [t1?.data.id, "running", undefined],
      [t2?.data.id, "queued", 1],
    ]);

    c1.answer({ text: "One" });
    const rest1 = await first.rest();
    expect(types(rest1)).toEqual(["text", "done", "turn"]);
    expect(rest1.map((m) => m.id)).toEqual([2, 3, 4]);
    expect(rest1.at(-1)?.data).toMatchObject({ state: "done" });

    const c2 = await fake.call(1);
    expect(c2.input.text).toBe("second");
    c2.text("Two");
    c2.answer({ text: "Two" });
    const rest2 = await second.rest();
    expect(types(rest2)).toEqual(["turn", "text", "done", "turn"]);
    expect(rest2[0]?.data).toMatchObject({ state: "running" });

    expect((await saved(chat, me)).map((m) => m.text)).toEqual(["first", "One", "second", "Two"]);
  });

  it("chats queue apart: a reply in one doesn't hold up another", async () => {
    const fake = drivenConcierge();
    const { signIn, newChat, send } = await turnApp(fake.concierge);
    const me = await signIn();
    const [a, b] = [await newChat(me), await newChat(me)];
    const ra = sse(await send(a, me, "in a"));
    const rb = sse(await send(b, me, "in b"));
    expect((await ra.take(1))[0]?.data).toMatchObject({ state: "running" });
    expect((await rb.take(1))[0]?.data).toMatchObject({ state: "running" });
    expect((await fake.call(1)).input.text).toBe("in b");
    for (const c of fake.calls) c.answer({ text: "ok" });
    await Promise.all([ra.rest(), rb.rest()]);
  });
});

describe("turns: resume", () => {
  it("after=N gets exactly the missed events, then live ones until the turn ends", async () => {
    const fake = drivenConcierge();
    const { signIn, newChat, send, call } = await turnApp(fake.concierge);
    const me = await signIn();
    const chat = await newChat(me);
    const post = sse(await send(chat, me, "hello"));
    const c = await fake.call(0);
    c.text("a");
    c.text("b");
    const seen = await post.take(3); // turn, a, b
    const turnId = String(seen[0]?.data.id);
    await post.leave(); // the tab closed: the turn carries on
    c.text("c");
    c.emit({ type: "status", label: "Looking at the market" });
    expect(c.input.signal?.aborted).toBe(false);

    const back = sse(await call(`/chats/${chat}/turns/${turnId}/events?after=3`, me));
    const replay = await back.take(3);
    // First: where the turn stood at seq 3 (cursor unchanged), then exactly seqs 4 and 5.
    expect(replay.map((m) => [m.id, m.data.type])).toEqual([
      [3, "turn"],
      [4, "text"],
      [5, "status"],
    ]);
    expect(replay[0]?.data).toMatchObject({ id: turnId, state: "running" });
    expect(replay[1]?.data).toMatchObject({ delta: "c" });
    c.text("d"); // live
    c.answer({ text: "abcd" });
    const live = await back.rest();
    expect(live.map((m) => [m.id, m.data.type])).toEqual([
      [6, "text"],
      [7, "done"],
      [8, "turn"],
    ]);
  });

  it("Last-Event-ID works too; a finished turn replays and ends; unknown turns are 404", async () => {
    const fake = drivenConcierge();
    const { signIn, newChat, send, call } = await turnApp(fake.concierge);
    const me = await signIn();
    const chat = await newChat(me);
    const post = sse(await send(chat, me, "hello"));
    const c = await fake.call(0);
    for (const d of ["a", "b", "c"]) c.text(d);
    c.answer({ text: "abc" });
    const all = await post.rest();
    const turnId = String(all[0]?.data.id);
    expect(all.map((m) => m.id)).toEqual([1, 2, 3, 4, 5, 6]);

    const events = (q: string, headers: Record<string, string> = {}) =>
      call(`/chats/${chat}/turns/${turnId}/events${q}`, me, { headers });
    const byHeader = await sse(await events("", { "Last-Event-ID": "3" })).rest();
    expect(byHeader.map((m) => [m.id, m.data.type])).toEqual([
      [3, "turn"],
      [4, "text"],
      [5, "done"],
      [6, "turn"],
    ]);
    // The header wins over an older ?after (a browser's reconnect keeps the first URL).
    expect((await sse(await events("?after=1", { "Last-Event-ID": "5" })).rest()).length).toBe(2);
    const fromStart = await sse(await events("?after=0")).rest();
    expect(fromStart.map((m) => m.id)).toEqual([1, 2, 3, 4, 5, 6]);
    const caughtUp = await sse(await events("?after=6")).rest();
    expect(caughtUp.map((m) => [m.id, m.data])).toEqual([
      [6, { type: "turn", id: turnId, state: "done" }],
    ]);
    const gone = await call(`/chats/${chat}/turns/${crypto.randomUUID()}/events`, me);
    expect(gone.status).toBe(404);
  });
});

describe("turns: clientId and ownership", () => {
  it("a retried POST with the same clientId attaches to the same turn; one message is saved", async () => {
    const fake = drivenConcierge();
    const { signIn, newChat, send, saved } = await turnApp(fake.concierge);
    const me = await signIn();
    const chat = await newChat(me);
    const clientId = crypto.randomUUID();
    const once = sse(await send(chat, me, "book it", { clientId }));
    const [a] = await once.take(1);
    const again = sse(await send(chat, me, "book it", { clientId }));
    const [b] = await again.take(1);
    expect(b?.data.id).toBe(a?.data.id);
    const c = await fake.call(0);
    c.text("Booked.");
    c.answer({ text: "Booked." });
    expect(types(await once.rest())).toEqual(["text", "done", "turn"]);
    expect(types(await again.rest())).toEqual(["text", "done", "turn"]);
    expect(fake.calls).toHaveLength(1);
    expect((await saved(chat, me)).map((m) => m.role)).toEqual(["user", "assistant"]);
    // Another send (another clientId) is another turn.
    const next = sse(await send(chat, me, "thanks", { clientId: crypto.randomUUID() }));
    expect((await next.take(1))[0]?.data.id).not.toBe(a?.data.id);
    (await fake.call(1)).answer({ text: "Any time." });
    await next.rest();
  });

  it("only the chat's owner can list, follow or stop its turns", async () => {
    const fake = drivenConcierge();
    const { signIn, newChat, send, call } = await turnApp(fake.concierge);
    const alice = await signIn();
    const bob = await signIn();
    const chat = await newChat(alice);
    const post = sse(await send(chat, alice, "hi"));
    const turnId = String((await post.take(1))[0]?.data.id);
    const base = `/chats/${chat}/turns`;
    expect((await call(base, bob)).status).toBe(404);
    expect((await call(`${base}/${turnId}/events`, bob)).status).toBe(404);
    expect((await call(`${base}/${turnId}/stop`, bob, { method: "POST" })).status).toBe(404);
    expect((await call(base, "")).status).toBe(401);
    expect((await call(`${base}/${turnId}/stop`, "", { method: "POST" })).status).toBe(401);
    // Bob's own chat can't reach Alice's turn either.
    const bobs = await newChat(bob);
    expect((await call(`/chats/${bobs}/turns/${turnId}/events`, bob)).status).toBe(404);
    expect(fake.calls[0]?.input.signal?.aborted ?? false).toBe(false);
    (await fake.call(0)).answer({ text: "hello" });
    await post.rest();
  });
});
