import { ScreenshotsCardSchema } from "@app/shared";
import { eq } from "drizzle-orm";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { createSession } from "../auth/session";
import { hires, marketAgents, quotes, users } from "../db/schema";
import { AGENT, ESCROW, setup } from "../live/fixture";
import { browseApprovals } from "./approvals";
import type { StepEvent } from "./browse-job";
import { browseShots, captionOf, pickShots } from "./browse-shots";
import { hireFollower } from "./follow";
import type { HiringService } from "./service";

const JOB = `http://localhost:8807/jobs/${ESCROW}`;
const TOKEN = "cd".repeat(32);
const ORIGIN = "http://localhost:3000";
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2];

const ev = (seq: number, type: string, more: Record<string, unknown> = {}): StepEvent => ({
  seq,
  at: 1_800_000_000_000 + seq * 1000,
  type,
  ...more,
});
const shot = (seq: number) => ({ shot: `/jobs/${ESCROW}/steps/${seq}/shot` });

/** A Browse job: what it did, step by step, and which screenshots it still keeps. */
const LOG = [
  ev(1, "status", { text: "Opening https://books.toscrape.com/" }),
  ev(2, "step", { label: "Open https://books.toscrape.com/?q=my+secret", ...shot(2) }),
  ev(3, "step", { label: 'Click "Mystery"', ...shot(3) }),
  ev(4, "step", { label: 'Type "4111 1111 1111 1111" into "Notes"', ...shot(4) }),
  ev(5, "approval_request", {
    id: "aaaaaaaaaaaa",
    what: 'Press "Send" on https://books.toscrape.com/contact',
    ...shot(5),
  }),
  ev(6, "approval", { id: "aaaaaaaaaaaa", decision: "approved" }),
  ev(7, "step", { label: 'Click "Next"' }), // its picture is gone already
  ev(8, "step", { label: 'Click "Quiet Fog"', ...shot(8) }),
  ev(9, "step", { label: "Finish", ...shot(9) }),
  ev(10, "result", { success: true, text: "Quiet Fog, £12.50" }),
];

function fakeAgent(o: { image?: number[]; done?: boolean } = {}) {
  const seen: { path: string; auth: string | null }[] = [];
  const fetchImpl = (async (url: string, init?: { headers?: Record<string, string> }) => {
    const path = String(url).replace(JOB, "");
    const auth = init?.headers?.authorization ?? null;
    seen.push({ path, auth });
    if (auth !== `Bearer ${TOKEN}`)
      return Response.json({ error: "read_token_required" }, { status: 401 });
    if (path === "") return Response.json({ status: "delivered", result: "Quiet Fog, £12.50" });
    if (path === "/steps") return Response.json({ events: LOG, done: o.done ?? true, waiting: [] });
    const n = /^\/steps\/(\d+)\/shot$/.exec(path)?.[1];
    if (n && LOG.some((e) => e.seq === Number(n) && e.shot))
      return new Response(new Uint8Array(o.image ?? JPEG));
    return Response.json({ error: "gone" }, { status: 404 });
  }) as unknown as typeof fetch;
  return { seen, fetchImpl };
}

async function world(agent = fakeAgent(), skill = "browse") {
  const s = await setup("held");
  await s.db
    .update(marketAgents)
    .set({ skill, name: "Browse" })
    .where(eq(marketAgents.address, AGENT));
  await s.db.update(quotes).set({ endpoint: "http://localhost:8807" }); // the job is under it
  await s.db
    .update(hires)
    .set({ jobUrl: JOB, agentName: "Browse", jobToken: TOKEN })
    .where(eq(hires.id, s.hire.id));
  const concierge = privateKeyToAccount(generatePrivateKey());
  const approvals = browseApprovals({
    db: s.db,
    concierge,
    fetchImpl: agent.fetchImpl,
    now: () => 0,
  });
  const app = createApp({
    appOrigin: ORIGIN,
    db: s.db,
    auth: {
      site: { rpID: "localhost", origin: ORIGIN, name: "Shikigami" },
      adminUsers: new Set(),
      secureCookies: false,
    },
    concierge: async () => ({ text: "", cards: [] }),
    hiring: { approvals, list: async () => [] } as unknown as HiringService,
  });
  const cookie = `app_session=${await createSession(s.db, s.user.id)}`;
  const call = (path: string, as = cookie) => app.request(path, { headers: { cookie: as } });
  return { ...s, agent, approvals, app, call };
}

describe("captions", () => {
  it("are one short line, with no query, no typed secret and no card or account number", () => {
    expect(captionOf("Open https://shop.example/search?q=my+address#x")).toBe(
      "Open shop.example/search",
    );
    expect(captionOf('Type "hunter2" into "Password"')).toBe('Type into "Password"');
    expect(captionOf('Type "4111-1111-1111-1111" into "Notes"')).toBe('Type "••••" into "Notes"');
    expect(captionOf('Type "Asha" into "First name"')).toBe('Type "Asha" into "First name"');
    expect(captionOf("Note phone: +91 98200 12345")).toBe("Note phone: +••••");
    expect(captionOf("Book on 2026-12-20")).toBe("Book on 2026-12-20"); // a date is not a number to hide
    expect(captionOf("a\u0000b\n\nc")).toBe("a b c");
    const long = captionOf(`Click "${"x".repeat(200)}"`);
    expect(long).toHaveLength(80);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("which screenshots tell the story", () => {
  it("first page, the question it asked, the last page, then one between; only kept ones", () => {
    expect(pickShots(LOG).map((e) => e.seq)).toEqual([2, 4, 5, 9]);
    expect(pickShots(LOG, 3).map((e) => e.seq)).toEqual([2, 5, 9]);
    expect(pickShots(LOG.slice(0, 4)).map((e) => e.seq)).toEqual([2, 3, 4]); // all, when few
    expect(pickShots(LOG.filter((e) => !e.shot))).toEqual([]);
  });
});

describe("the delivered message's screenshots card", () => {
  it("carries the chosen steps, through the owner-only proxy, with safe captions", async () => {
    const w = await world();
    const card = await browseShots(w.approvals.jobs).cardFor(w.hire);
    expect(ScreenshotsCardSchema.parse(card)).toBeTruthy();
    expect(card).toMatchObject({ type: "screenshots", hireId: w.hire.id, agentName: "Browse" });
    expect(card?.items.map((i) => [i.n, i.caption])).toEqual([
      [2, "Open books.toscrape.com"],
      [4, 'Type "••••" into "Notes"'],
      [5, 'Asked you first: Press "Send" on books.toscrape.com/contact'],
      [9, "Finished on this page"],
    ]);
    expect(card?.items[0]?.url).toBe(`/api/chats/${w.chat.id}/hires/${w.hire.id}/shots/2`);
    expect(card?.items[0]?.at).toBe(new Date(1_800_000_002_000).toISOString());
    expect(JSON.stringify(card)).not.toContain("localhost:8807"); // never the agent's address
  });

  it("is never made for an agent that isn't a browsing one", async () => {
    const w = await world(fakeAgent(), "hotels");
    expect(await browseShots(w.approvals.jobs).cardFor(w.hire)).toBeNull();
  });
});

describe("the screenshot proxy", () => {
  it("is the chat owner's only", async () => {
    const w = await world();
    const path = `/chats/${w.chat.id}/hires/${w.hire.id}/shots/2`;
    expect((await w.app.request(path)).status).toBe(401);
    const [stranger] = await w.db.insert(users).values({}).returning();
    const other = `app_session=${await createSession(w.db, stranger?.id ?? "")}`;
    expect((await w.call(path, other)).status).toBe(404);
    expect(w.agent.seen).toEqual([]); // the agent was never asked
  });

  it("reads the picture with the job's token and passes it on, as a picture only", async () => {
    const w = await world();
    const res = await w.call(`/chats/${w.chat.id}/hires/${w.hire.id}/shots/9`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, max-age=300");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual(JPEG);
    expect(w.agent.seen).toEqual([{ path: "/steps/9/shot", auth: `Bearer ${TOKEN}` }]);
  });

  it("serves a PNG as a PNG, and never passes on what isn't a picture", async () => {
    const png = await world(fakeAgent({ image: [0x89, 0x50, 0x4e, 0x47, 0, 0] }));
    const ok = await png.call(`/chats/${png.chat.id}/hires/${png.hire.id}/shots/9`);
    expect(ok.headers.get("content-type")).toBe("image/png");
    const html = await world(fakeAgent({ image: [...Buffer.from("<html>secret</html>")] }));
    const res = await html.call(`/chats/${html.chat.id}/hires/${html.hire.id}/shots/9`);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("secret");
  });

  it("says 410 once the agent no longer keeps it, and 404 for what was never there", async () => {
    const w = await world();
    const gone = await w.call(`/chats/${w.chat.id}/hires/${w.hire.id}/shots/7`);
    expect(gone.status).toBe(410);
    expect(await gone.json()).toMatchObject({ error: "gone" });
    for (const n of ["0", "-1", "1e3", "abc", "1234567"])
      expect((await w.call(`/chats/${w.chat.id}/hires/${w.hire.id}/shots/${n}`)).status).toBe(404);
    const other = await world(fakeAgent(), "hotels");
    expect(
      (await other.call(`/chats/${other.chat.id}/hires/${other.hire.id}/shots/9`)).status,
    ).toBe(404);
    expect(other.agent.seen).toEqual([]);
  });

  it("tells the hire card the newest screenshot while the job runs", async () => {
    const w = await world(fakeAgent({ done: false }));
    const res = await w.call(`/chats/${w.chat.id}/hires/${w.hire.id}/shots`);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({
      latest: {
        n: 9,
        url: `/api/chats/${w.chat.id}/hires/${w.hire.id}/shots/9`,
        caption: "Finished on this page",
        at: new Date(1_800_000_009_000).toISOString(),
      },
      done: false,
    });
    const other = await world(fakeAgent(), "hotels");
    expect((await other.call(`/chats/${other.chat.id}/hires/${other.hire.id}/shots`)).status).toBe(
      404,
    );
  });
});

describe("following a Browse hire to the end", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function follow(escrowState: "delivered" | "refunded") {
    const w = await world();
    vi.stubGlobal("fetch", w.agent.fetchImpl); // what agentFetch sends through, in tests
    const posted: { text: string; cards: unknown[] }[] = [];
    const registry = {
      getEscrow: async () => ({ state: escrowState, deliveredAt: 1000n, reviewSeconds: 900 }),
    };
    const chats = {
      add: async (_c: string, _r: string, text: string, cards: unknown[] = []) => {
        posted.push({ text, cards });
        return {} as never;
      },
    };
    await hireFollower(w.db, registry as never, chats).tick();
    return { ...w, posted };
  }

  it("posts the answer with what it saw: the chosen steps' screenshots", async () => {
    const t = await follow("delivered");
    expect(t.posted).toHaveLength(1);
    expect(t.posted[0]?.text).toContain("Delivered: Park Inn, 2 nights");
    expect(t.posted[0]?.text).toContain("Quiet Fog, £12.50");
    const [card] = (t.posted[0]?.cards ?? []) as { type: string; items: { n: number }[] }[];
    expect(card?.type).toBe("screenshots");
    expect(card?.items.map((i) => i.n)).toEqual([2, 4, 5, 9]);
    // Every read of the job carried its read token.
    expect(t.agent.seen.every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("shows where it stopped when it hands the task back and refunds", async () => {
    const t = await follow("refunded");
    expect(t.posted[0]?.text).toContain("couldn't do it and refunded the fee");
    expect(t.posted[0]?.cards).toEqual([expect.objectContaining({ type: "screenshots" })]);
  });
});
