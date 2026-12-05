import { approveStepMessage } from "@app/shared";
import { eq } from "drizzle-orm";
import { recoverMessageAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createSession } from "../auth/session";
import { hires, marketAgents, users } from "../db/schema";
import { approvalEvents } from "../live/approvals";
import { chatLive } from "../live/build";
import { AGENT, ctx, ESCROW, setup } from "../live/fixture";
import { browseApprovals } from "./approvals";
import type { HiringService } from "./service";

const JOB = `http://localhost:8807/jobs/${ESCROW}`;
const concierge = privateKeyToAccount(generatePrivateKey());
const ORIGIN = "http://localhost:3000";

type Posted = { path: string; body: { approve: boolean; signature: `0x${string}` } };

/** A browsing agent's job log, as `GET <jobUrl>/steps` serves it, and its answer endpoint. */
function fakeAgent(o: { answer?: number; shot?: number[]; token?: string } = {}) {
  const state = {
    events: [
      { seq: 1, at: 1_800_000_000_000, type: "status", text: "Opening" },
      {
        seq: 2,
        at: 1_800_000_010_000,
        type: "approval_request",
        id: "aaaaaaaaaaaa",
        what: 'Press "Send" on https://books.toscrape.com/contact',
        url: "https://books.toscrape.com/contact",
        expiresAt: 1_800_000_190_000,
        shot: `/jobs/${ESCROW}/steps/2/shot`,
      },
    ] as Record<string, unknown>[],
    waiting: [{ id: "aaaaaaaaaaaa" }],
    done: false,
  };
  const posts: Posted[] = [];
  const seen: { path: string; auth: string | null }[] = [];
  const fetchImpl = (async (
    url: string,
    init?: { method?: string; body?: string; headers?: Record<string, string> },
  ) => {
    const path = url.replace(JOB, "");
    const auth = init?.headers?.authorization ?? null;
    seen.push({ path, auth });
    // A private job: without its read token the agent shows no steps and no pictures.
    if (o.token && init?.method !== "POST" && auth !== `Bearer ${o.token}`)
      return Response.json({ error: "read_token_required" }, { status: 401 });
    if (init?.method === "POST") {
      posts.push({ path, body: JSON.parse(init.body ?? "{}") });
      return Response.json({ ok: true }, { status: o.answer ?? 200 });
    }
    if (path === "/steps") return Response.json(state);
    if (path === "/steps/2/shot")
      return new Response(new Uint8Array(o.shot ?? [0xff, 0xd8, 0xff, 1]));
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { state, posts, seen, fetchImpl };
}

async function world(agent = fakeAgent(), skill = "browse", jobToken: string | null = null) {
  const s = await setup("held");
  await s.db
    .update(marketAgents)
    .set({ skill, name: "Browse" })
    .where(eq(marketAgents.address, AGENT));
  await s.db
    .update(hires)
    .set({ jobUrl: JOB, agentName: "Browse", jobToken })
    .where(eq(hires.id, s.hire.id));
  const approvals = browseApprovals({
    db: s.db,
    concierge,
    fetchImpl: agent.fetchImpl,
    now: () => 0,
  });
  return { ...s, agent, approvals };
}

describe("a browsing agent's questions", () => {
  it("reads what it asks, with the page, the site and the way out", async () => {
    const { approvals, chat, hire } = await world();
    const [a] = await approvals.forChat(chat.id);
    expect(a).toMatchObject({
      id: "aaaaaaaaaaaa",
      hireId: hire.id,
      status: "pending",
      site: "books.toscrape.com",
      hasShot: true,
      what: 'Press "Send" on https://books.toscrape.com/contact',
    });
    expect(a?.expiresAt).toBe(new Date(1_800_000_190_000).toISOString());
  });

  it("ignores any agent that isn't a browsing one, and a page that isn't http(s)", async () => {
    const other = await world(fakeAgent(), "hotels");
    expect(await other.approvals.forChat(other.chat.id)).toEqual([]);
    const odd = fakeAgent();
    odd.state.events[1] = { ...odd.state.events[1], url: "javascript:alert(1)" };
    const w = await world(odd);
    expect((await w.approvals.forChat(w.chat.id))[0]).toMatchObject({ url: null, site: null });
  });

  it("follows a question to its end: answered, or lapsed", async () => {
    const agent = fakeAgent();
    const { approvals, chat } = await world(agent);
    agent.state.events.push({
      seq: 3,
      at: 1,
      type: "approval",
      id: "aaaaaaaaaaaa",
      decision: "declined",
    });
    agent.state.waiting = [];
    expect((await approvals.forChat(chat.id))[0]?.status).toBe("declined");
    agent.state.events.pop();
    const w = await world(agent);
    expect((await w.approvals.forChat(w.chat.id))[0]?.status).toBe("expired"); // nobody waiting any more
  });

  it("signs the answer with the limit's AI key, for that very question and decision", async () => {
    const agent = fakeAgent();
    const { approvals, chat, hire } = await world(agent);
    const a = await approvals.answer(chat.id, hire.id, "aaaaaaaaaaaa", true);
    expect(a.status).toBe("approved");
    const [post] = agent.posts;
    expect(post?.path).toBe("/approvals/aaaaaaaaaaaa");
    expect(post?.body.approve).toBe(true);
    expect(
      await recoverMessageAddress({
        message: approveStepMessage(ESCROW, "aaaaaaaaaaaa", true),
        signature: post?.body.signature as `0x${string}`,
      }),
    ).toBe(concierge.address);
    // The same signature does not stand for a "no".
    expect(
      await recoverMessageAddress({
        message: approveStepMessage(ESCROW, "aaaaaaaaaaaa", false),
        signature: post?.body.signature as `0x${string}`,
      }),
    ).not.toBe(concierge.address);
  });

  it("says so when it isn't waiting any more, and never sends for another chat's job", async () => {
    const lapsed = await world(fakeAgent({ answer: 409 }));
    await expect(
      lapsed.approvals.answer(lapsed.chat.id, lapsed.hire.id, "aaaaaaaaaaaa", true),
    ).rejects.toThrow("isn't waiting");
    const w = await world();
    await expect(
      w.approvals.answer("00000000-0000-4000-8000-000000000000", w.hire.id, "aaaaaaaaaaaa", true),
    ).rejects.toThrow("No such job");
    expect(w.agent.posts).toEqual([]);
  });
});

describe("a private job's read token", () => {
  const TOKEN = "ab".repeat(32);

  it("is sent with every read of the steps and the screenshot, and reads them", async () => {
    const agent = fakeAgent({ token: TOKEN });
    const { approvals, chat, hire } = await world(agent, "browse", TOKEN);
    expect((await approvals.forChat(chat.id)).map((a) => a.id)).toEqual(["aaaaaaaaaaaa"]);
    expect((await approvals.shot(chat.id, hire.id, "aaaaaaaaaaaa"))?.length).toBeGreaterThan(0);
    const reads = agent.seen.filter((s) => s.path.startsWith("/steps"));
    expect(reads.map((r) => r.path)).toContain("/steps/2/shot");
    expect(reads.every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("without it (an old job) the agent shows nothing, and the chat just has no questions", async () => {
    const { approvals, chat, hire } = await world(fakeAgent({ token: TOKEN }), "browse", null);
    expect(await approvals.forChat(chat.id)).toEqual([]);
    expect(await approvals.shot(chat.id, hire.id, "aaaaaaaaaaaa")).toBeNull();
  });
});

describe("the chat's routes", () => {
  async function app(agent = fakeAgent()) {
    const w = await world(agent);
    const a = createApp({
      appOrigin: ORIGIN,
      db: w.db,
      auth: {
        site: { rpID: "localhost", origin: ORIGIN, name: "Shikigami" },
        adminUsers: new Set(),
        secureCookies: false,
      },
      concierge: async () => ({ text: "", cards: [] }),
      hiring: { approvals: w.approvals, list: async () => [] } as unknown as HiringService,
    });
    const cookie = `app_session=${await createSession(w.db, w.user.id)}`;
    const call = (path: string, init: RequestInit = {}) =>
      a.request(path, { ...init, headers: { "content-type": "application/json", cookie } });
    return { ...w, a, cookie, call };
  }

  it("lists the questions, answers one, tells the chat, and is the owner's only", async () => {
    const t = await app();
    expect((await t.a.request(`/chats/${t.chat.id}/approvals`)).status).toBe(401);
    const [stranger] = await t.db.insert(users).values({}).returning();
    const other = `app_session=${await createSession(t.db, stranger?.id ?? "")}`;
    expect(
      (await t.a.request(`/chats/${t.chat.id}/approvals`, { headers: { cookie: other } })).status,
    ).toBe(404);

    const list = (await (await t.call(`/chats/${t.chat.id}/approvals`)).json()) as {
      approvals: { id: string; status: string }[];
    };
    expect(list.approvals.map((a) => a.status)).toEqual(["pending"]);

    const path = `/chats/${t.chat.id}/hires/${t.hire.id}/approvals/aaaaaaaaaaaa`;
    expect((await t.call(path, { method: "POST", body: "{}" })).status).toBe(400);
    expect(
      (await t.call(`${path.slice(0, -12)}nothex`, { method: "POST", body: "{}" })).status,
    ).toBe(404);
    const res = await t.call(path, { method: "POST", body: JSON.stringify({ approve: false }) });
    expect(res.status).toBe(200);
    expect(t.agent.posts[0]?.body.approve).toBe(false);
    const msgs = (await (await t.call(`/chats/${t.chat.id}`)).json()) as {
      messages?: { text: string }[];
    };
    expect(JSON.stringify(msgs)).toContain("You declined Browse");
  });

  it("passes the screenshot through, without the agent's address", async () => {
    const t = await app();
    const res = await t.call(`/chats/${t.chat.id}/hires/${t.hire.id}/approvals/aaaaaaaaaaaa/shot`);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff, 1]);
  });

  it("never passes on a reply that isn't a JPEG or PNG (an internal page, say)", async () => {
    const t = await app(fakeAgent({ shot: [...Buffer.from("<html>secret</html>")] }));
    const res = await t.call(`/chats/${t.chat.id}/hires/${t.hire.id}/approvals/aaaaaaaaaaaa/shot`);
    expect(res.status).toBe(404);
  });

  it("serves a PNG as a PNG", async () => {
    const t = await app(fakeAgent({ shot: [0x89, 0x50, 0x4e, 0x47, 0, 0] }));
    const res = await t.call(`/chats/${t.chat.id}/hires/${t.hire.id}/approvals/aaaaaaaaaaaa/shot`);
    expect(res.headers.get("content-type")).toBe("image/png");
  });
});

describe("the live view", () => {
  it("shows the question waiting, with a countdown, and later its answer", async () => {
    const agent = fakeAgent();
    const { db, chat, hire, approvals } = await world(agent);
    const waiting = (await chatLive(ctx(db, chat.id), [approvalEvents(approvals)])).find(
      (e) => e.kind === "approval",
    );
    expect(waiting).toMatchObject({
      id: `approval:${hire.id}:aaaaaaaaaaaa`,
      state: "now",
      label: "Browse is waiting for your OK",
      actor: { name: "Browse" },
    });
    expect(waiting?.endsAt).toBeTruthy();
    agent.state.events.push({
      seq: 3,
      at: 1,
      type: "approval",
      id: "aaaaaaaaaaaa",
      decision: "approved",
    });
    agent.state.waiting = [];
    const later = browseApprovals({ db, concierge, fetchImpl: agent.fetchImpl, now: () => 0 });
    const done = (await chatLive(ctx(db, chat.id), [approvalEvents(later)])).find(
      (e) => e.kind === "approval",
    );
    expect(done).toMatchObject({ state: "done", label: "You said yes" });
  });
});
