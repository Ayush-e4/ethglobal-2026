import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, SESSION_COOKIE } from "../../auth/session";
import { chatStore } from "../../chats/store";
import { agentRuns, chats, memories, messages, users } from "../../db/schema";
import { call, reply, say, setupBrain } from "../testkit";

const ORIGIN = "http://localhost:3000";
async function setup(steps: Parameters<typeof setupBrain>[0] = []) {
  const t = await setupBrain(steps);
  const app = createApp({
    appOrigin: ORIGIN,
    db: t.db,
    auth: {
      site: { rpID: "localhost", origin: ORIGIN, name: "S" },
      adminUsers: new Set(),
      secureCookies: false,
    },
    concierge: t.brain.assistant,
    brain: { ...t.brain, pollMs: 20 },
  });
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, t.user.id)}`;
  const req = (path: string, init: RequestInit & { as?: string } = {}) =>
    app.request(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init.headers as object),
        ...(init.as === "none" ? {} : { Cookie: init.as ?? cookie }),
      },
    });
  return { t, app, req, cookie };
}
const body = (v: unknown) => ({ body: JSON.stringify(v) });

describe("memories routes", () => {
  it("list (active and pending), edit, pin, confirm, delete, restore; private to the owner", async () => {
    const { t, req } = await setup();
    const m = t.brain.memories;
    const meta = { actor: "chat_tool" as const, source: "explicit" as const };
    const a = await m.add(
      t.user.id,
      { content: "Likes oat milk", kind: "preference", tags: ["food"] },
      meta,
    );
    const p = await m.add(
      t.user.id,
      { content: "Has a cat", kind: "fact" },
      { ...meta, status: "pending_confirm" },
    );
    if ("refused" in a || "refused" in p) throw new Error("refused");
    const list = (await (await req("/memories")).json()) as { memories: Record<string, unknown>[] };
    expect(list.memories.map((x) => x.status).sort()).toEqual(["active", "pending_confirm"]);
    expect(Object.keys(list.memories[0] ?? {}).sort()).toEqual([
      "content",
      "createdAt",
      "id",
      "kind",
      "lastUsedAt",
      "pinned",
      "source",
      "status",
      "subject",
      "subjectName",
      "tags",
      "updatedAt",
    ]);
    expect(
      (
        await req(`/memories/${a.memory.id}`, {
          method: "PATCH",
          ...body({ content: "Likes soy milk" }),
        })
      ).status,
    ).toBe(200);
    const edited = (await (await req("/memories")).json()) as {
      memories: { content: string; source: string }[];
    };
    expect(edited.memories.find((x) => x.content === "Likes soy milk")?.source).toBe("user_edit");
    expect(
      (
        (await (
          await req(`/memories/${a.memory.id}`, { method: "PATCH", ...body({ pinned: true }) })
        ).json()) as { pinned: boolean }
      ).pinned,
    ).toBe(true);
    expect(
      (
        (await (
          await req(`/memories/${p.memory.id}`, { method: "PATCH", ...body({ status: "active" }) })
        ).json()) as { status: string }
      ).status,
    ).toBe("active");
    expect(
      (await req(`/memories/${a.memory.id}`, { method: "PATCH", ...body({ nonsense: 1 }) })).status,
    ).toBe(400);
    expect((await req(`/memories/${p.memory.id}`, { method: "DELETE" })).status).toBe(200);
    expect(
      ((await (await req("/memories")).json()) as { memories: unknown[] }).memories,
    ).toHaveLength(1);
    expect((await req(`/memories/${p.memory.id}/restore`, { method: "POST" })).status).toBe(200);
    expect(
      ((await (await req("/memories")).json()) as { memories: unknown[] }).memories,
    ).toHaveLength(2);
    const [other] = await t.db.insert(users).values({ isDemo: true }).returning();
    const stranger = `${SESSION_COOKIE}=${await createSession(t.db, other?.id ?? "")}`;
    expect((await req(`/memories/${a.memory.id}`, { method: "DELETE", as: stranger })).status).toBe(
      404,
    );
    expect((await req("/memories", { as: "none" })).status).toBe(401);
    expect(await t.db.select().from(memories)).toHaveLength(2);
  });
});

describe("settings and loops routes", () => {
  it("settings: no timezone until the browser sets one; PUT validates and returns what's saved", async () => {
    const { req } = await setup();
    const first = (await (await req("/settings")).json()) as Record<string, unknown>;
    expect(first).toEqual({
      memoryMode: "on",
      proactiveLevel: "low",
      quietStart: null,
      quietEnd: null,
      timezone: null,
      customInstructions: "",
    });
    const next = {
      memoryMode: "paused",
      proactiveLevel: "normal",
      quietStart: "22:00",
      quietEnd: "08:00",
      timezone: "Europe/Lisbon",
      customInstructions: "Be brief.",
    };
    expect(await (await req("/settings", { method: "PUT", ...body(next) })).json()).toEqual(next);
    expect(await (await req("/settings")).json()).toEqual(next);
    expect(
      (await req("/settings", { method: "PUT", ...body({ ...next, timezone: "Mars/Base" }) }))
        .status,
    ).toBe(400);
    expect(
      (await req("/settings", { method: "PUT", ...body({ ...next, quietStart: "25:00" }) })).status,
    ).toBe(400);
  });

  it("loops: list open ones, done / snooze / cancel", async () => {
    const { t, req } = await setup();
    const r = await t.brain.loops.createReminder(t.user.id, null, {
      title: "Water plants",
      dueAt: new Date("2026-12-06T08:00:00Z"),
    });
    if ("error" in r) throw new Error(r.error);
    const list = (await (await req("/loops")).json()) as {
      loops: { id: string; title: string; dueAt: string }[];
    };
    expect(list.loops).toHaveLength(1);
    expect(Object.keys(list.loops[0] ?? {}).sort()).toEqual([
      "chatId",
      "createdAt",
      "detail",
      "dueAt",
      "id",
      "kind",
      "nextCheckAt",
      "rrule",
      "status",
      "title",
    ]);
    const snoozed = (await (
      await req(`/loops/${r.id}`, {
        method: "PATCH",
        ...body({ action: "snooze", until: "2026-12-07T08:00:00Z" }),
      })
    ).json()) as { status: string; dueAt: string };
    expect(snoozed).toMatchObject({ status: "snoozed", dueAt: "2026-12-07T08:00:00.000Z" });
    expect(
      (
        (await (
          await req(`/loops/${r.id}`, { method: "PATCH", ...body({ action: "done" }) })
        ).json()) as { status: string }
      ).status,
    ).toBe("done");
    expect(((await (await req("/loops")).json()) as { loops: unknown[] }).loops).toEqual([]);
    expect(
      (await req(`/loops/${r.id}`, { method: "PATCH", ...body({ action: "explode" }) })).status,
    ).toBe(400);
  });
});

describe("tasks and runs", () => {
  it("start_task queues a run; the worker posts the result back and logs events", async () => {
    const t = await setup([
      reply([
        call("start_task", { goal: "Compare three laptop chargers", title: "Charger research" }),
      ]),
      reply([say("On it: I started that in the background.")]),
      // the worker's model call
      reply([
        { type: "web_search_call", id: "w" },
        {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: "Charger A is best.",
              annotations: [
                { type: "url_citation", url: "https://example.com/a", title: "Review A" },
              ],
            },
          ],
        },
      ]),
    ]);
    const store = chatStore(t.t.db);
    const msg = await store.add(t.t.chat.id, "user", "research chargers for me");
    const out = await t.t.brain.assistant({
      context: { user: t.t.user, chatId: t.t.chat.id },
      text: "research chargers for me",
      messageId: msg.id,
      emit: (e) => t.t.events.push(e),
    });
    const saved = await store.saveReply(t.t.chat.id, out);
    const run = t.t.events.find((e) => e.type === "run");
    expect(run).toMatchObject({ title: "Charger research", status: "queued" });
    const [row] = await t.t.db.select().from(agentRuns);
    expect(row).toMatchObject({ kind: "task", status: "queued" });
    await t.t.drain("agent.run");
    const [done] = await t.t.db.select().from(agentRuns);
    expect(done?.status).toBe("succeeded");
    expect(((done?.output ?? {}) as { text: string }).text).toContain("Charger A is best.");
    expect(((done?.output ?? {}) as { text: string }).text).toContain(
      "[Review A](https://example.com/a)",
    );
    const posted = (await t.t.db.select().from(messages)).filter((m) => m.followup);
    expect(posted[0]).toMatchObject({ runId: row?.id });
    expect(t.t.told).toHaveLength(1);
    // The route view: the reply that started it, and the result message, both carry the run card.
    const view = (await (await t.req(`/chats/${t.t.chat.id}`)).json()) as {
      messages: { id: string; proactive: boolean; runs?: { status: string }[] }[];
    };
    expect(view.messages.find((m) => m.id === saved.id)?.runs?.[0]?.status).toBe("succeeded");
    expect(view.messages.find((m) => m.proactive)?.runs).toHaveLength(1);
    // GET /runs/:id and its events, with Last-Event-ID.
    const got = (await (await t.req(`/runs/${row?.id}`)).json()) as Record<string, unknown>;
    expect(got).toMatchObject({
      title: "Charger research",
      status: "succeeded",
      error: null,
      stepCount: 1,
    });
    const sse = await (await t.req(`/runs/${row?.id}/events`)).text();
    const ids = [...sse.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
    expect(ids.length).toBeGreaterThan(3);
    expect(sse).not.toMatch(/^event:/m);
    expect(sse).toContain('"payload":{"status":"succeeded"}');
    expect(sse).toMatch(/"type":"message","payload":\{"text":"Charger A is best/);
    const resumed = await (
      await t.req(`/runs/${row?.id}/events`, { headers: { "last-event-id": String(ids.at(-2)) } })
    ).text();
    expect([...resumed.matchAll(/^id: (\d+)$/gm)]).toHaveLength(1);
  });

  it("a person can't read someone else's run; at most three open tasks; failures are reported", async () => {
    const { t, req } = await setup([]);
    const [other] = await t.db.insert(users).values({ isDemo: true }).returning();
    const [oc] = await t.db
      .insert(chats)
      .values({ userId: other?.id ?? "", title: "x" })
      .returning();
    const [run] = await t.db
      .insert(agentRuns)
      .values({ userId: other?.id ?? "", chatId: oc?.id, kind: "task", title: "secret" })
      .returning();
    expect((await req(`/runs/${run?.id}`)).status).toBe(404);
    expect((await req(`/runs/${run?.id}/events`)).status).toBe(404);
    for (let i = 0; i < 3; i++)
      await t.brain.runs.start(t.user.id, t.chat.id, { goal: "g", title: `t${i}` });
    expect(
      await t.brain.runs.start(t.user.id, t.chat.id, { goal: "g", title: "t4" }),
    ).toMatchObject({ error: expect.stringContaining("Three") });
    // The model has no more steps: the worker reports the failure instead of crashing.
    await t.drain("agent.run");
    const runs = await t.db.select().from(agentRuns);
    expect(runs.filter((r) => r.status === "failed")).toHaveLength(3);
  });
});
