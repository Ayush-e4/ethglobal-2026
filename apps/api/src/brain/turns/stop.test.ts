import type { Card } from "@app/shared";
import { describe, expect, it } from "vitest";
import { abortError, drivenConcierge, sse, turnApp, types } from "./testkit";

const HIRE: Card = {
  type: "hire",
  hireId: "h1",
  title: "Sea Breeze",
  feeUnits: "20000",
  undoUntil: new Date().toISOString(),
  payTx: "0.0.1@1.2",
};

async function setup(limits = {}) {
  const fake = drivenConcierge();
  const app = await turnApp(fake.concierge, limits);
  const me = await app.signIn();
  const chat = await app.newChat(me);
  const stop = async (turnId: unknown) =>
    (await (
      await app.call(`/chats/${chat}/turns/${turnId}/stop`, me, { method: "POST" })
    ).json()) as { state: string };
  return { ...app, fake, me, chat, stop };
}

describe("stopping a turn", () => {
  it("a queued turn leaves the queue at once; its question stays, marked not answered", async () => {
    const { fake, send, me, chat, stop, saved } = await setup();
    const first = sse(await send(chat, me, "first"));
    await first.take(1);
    const second = sse(await send(chat, me, "second"));
    const [queued] = await second.take(1);
    expect(await stop(queued?.data.id)).toEqual({ state: "stopped" });
    const rest = await second.rest();
    expect(rest.map((m) => m.data)).toEqual([
      { type: "text", delta: "Not answered (stopped)." },
      { type: "done", messageId: expect.any(String) },
      { type: "turn", id: queued?.data.id, state: "stopped" },
    ]);
    expect(await stop(queued?.data.id)).toEqual({ state: "stopped" }); // again: the same
    (await fake.call(0)).answer({ text: "One" });
    await first.rest();
    expect(fake.calls).toHaveLength(1); // the stopped one never ran
    expect((await saved(chat, me)).map((m) => m.text)).toEqual([
      "first",
      "One",
      "second",
      "Not answered (stopped).",
    ]);
  });

  it("a running turn gets its signal; what was written is saved with (stopped)", async () => {
    const { fake, send, me, chat, stop, saved } = await setup();
    const post = sse(await send(chat, me, "plan a trip"));
    const [t] = await post.take(1);
    const c = await fake.call(0);
    c.text("Here's a start");
    // Today's model loop throws when its stream is aborted: the runner saves what was written.
    c.input.signal?.addEventListener("abort", () => c.fail(abortError()));
    expect(await stop(t?.data.id)).toEqual({ state: "stopped" });
    expect(c.input.signal?.aborted).toBe(true);
    const rest = await post.rest();
    expect(types(rest)).toEqual(["text", "text", "done", "turn"]);
    expect(rest[1]?.data).toEqual({ type: "text", delta: "\n\n(stopped)" });
    expect(rest.at(-1)?.data).toMatchObject({ state: "stopped" });
    expect((await saved(chat, me)).map((m) => m.text)).toEqual([
      "plan a trip",
      "Here's a start\n\n(stopped)",
    ]);
  });

  it("a concierge that returns its partial reply on stop has it saved as is", async () => {
    const { fake, send, me, chat, stop, saved } = await setup();
    const post = sse(await send(chat, me, "hi"));
    const [t] = await post.take(1);
    const c = await fake.call(0);
    c.input.signal?.addEventListener("abort", () => c.answer({ text: "Half (stopped)" }));
    expect(await stop(t?.data.id)).toEqual({ state: "stopped" });
    await post.rest();
    expect((await saved(chat, me)).at(-1)?.text).toBe("Half (stopped)");
  });

  it("a payment under way finishes first: stop answers `running`, then the turn stops with its card", async () => {
    const { fake, send, me, chat, stop, saved, call } = await setup({ stopWaitMs: 30 });
    const post = sse(await send(chat, me, "book it"));
    const [t] = await post.take(1);
    const c = await fake.call(0);
    let stopAsked = false;
    c.input.signal?.addEventListener("abort", () => {
      stopAsked = true; // the loop notes it and stops after the payment
    });
    expect(await stop(t?.data.id)).toEqual({ state: "running" });
    expect(stopAsked).toBe(true);
    c.emit({ type: "card", card: HIRE }); // the hire completed
    c.fail(abortError()); // then the loop stopped
    const rest = await post.rest();
    expect(types(rest)).toEqual(["card", "text", "done", "turn"]);
    const reply = (await saved(chat, me)).at(-1);
    expect(reply?.text).toBe("(stopped)");
    expect(reply?.cards.map((x) => x.type)).toEqual(["hire"]); // the paid hire is kept
    const listed = (await (await call(`/chats/${chat}/turns`, me)).json()) as {
      turns: { state: string }[];
    };
    expect(listed.turns.map((x) => x.state)).toEqual(["stopped"]);
  });

  it("a reader leaving never stops a turn (an agent may already be paid)", async () => {
    const { fake, send, me, chat, saved } = await setup();
    const post = sse(await send(chat, me, "book it"));
    await post.take(1);
    await post.leave();
    const c = await fake.call(0);
    await new Promise((r) => setTimeout(r, 20));
    expect(c.input.signal?.aborted).toBe(false);
    c.emit({ type: "card", card: HIRE });
    c.answer({ text: "Booked.", cards: [HIRE] });
    await expect
      .poll(async () => (await saved(chat, me)).map((m) => m.text))
      .toEqual(["book it", "Booked."]);
  });
});

describe("a turn that fails", () => {
  it("emits error then turn: error, says sorry in the chat, and the next turn still runs", async () => {
    const { fake, send, me, chat, saved } = await setup();
    const first = sse(await send(chat, me, "first"));
    await first.take(1);
    const second = sse(await send(chat, me, "second"));
    await second.take(1);
    const c1 = await fake.call(0);
    c1.text("Hm");
    c1.fail(new Error("the model sent no response"));
    const rest = await first.rest();
    expect(rest.map((m) => m.data.type)).toEqual(["text", "error", "turn"]);
    expect(rest[1]?.data).toEqual({
      type: "error",
      message: "Something went wrong. Please try again.",
    });
    expect(rest[2]?.data).toMatchObject({ state: "error" });
    const c2 = await fake.call(1); // the queue moved on
    c2.answer({ text: "Two" });
    expect(types(await second.rest())).toEqual(["turn", "done", "turn"]);
    expect((await saved(chat, me)).map((m) => m.text)).toEqual([
      "first",
      "Sorry, something went wrong. Please try again.",
      "second",
      "Two",
    ]);
  });

  it("a turn that never returns is stopped by the time limit, and the chat's queue moves on", async () => {
    const { fake, send, me, chat } = await setup({ maxTurnMs: 40, stopGraceMs: 40 });
    const first = sse(await send(chat, me, "first"));
    await first.take(1);
    const stuck = await fake.call(0);
    stuck.text("Half an ans"); // then it hangs, ignoring the stop
    const second = sse(await send(chat, me, "second"));
    await second.take(1); // queued behind the stuck one
    const next = await fake.call(1); // the queue moved on after the limit
    expect(stuck.input.signal?.aborted).toBe(true); // it was told to stop first
    next.answer({ text: "Second answer." });
    const rest = await first.rest();
    expect(rest.at(-1)?.data).toMatchObject({ type: "turn", state: "stopped" });
    stuck.text(" ...late"); // a late event from the given-up turn goes nowhere
    expect(JSON.stringify(rest)).not.toContain("late");
  });
});
