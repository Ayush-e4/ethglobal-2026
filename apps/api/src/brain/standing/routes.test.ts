import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, SESSION_COOKIE } from "../../auth/session";
import { users } from "../../db/schema";
import { setupStanding } from "./testkit";

const ORIGIN = "http://localhost:3000";
async function setup(prices?: number[]) {
  const t = await setupStanding({ prices });
  const app = createApp({
    appOrigin: ORIGIN,
    db: t.db,
    auth: {
      site: { rpID: "localhost", origin: ORIGIN, name: "S" },
      adminUsers: new Set(),
      secureCookies: false,
    },
    concierge: t.brain.assistant,
    brain: t.brain,
  });
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, t.user.id)}`;
  const req = (path: string, init: RequestInit & { as?: string } = {}) =>
    app.request(path, {
      ...init,
      headers: { "Content-Type": "application/json", Cookie: init.as ?? cookie },
    });
  const send = (body: unknown, as?: string) =>
    req(`/chats/${t.chat.id}/messages`, { method: "POST", body: JSON.stringify(body), as });
  return { t, req, send };
}

describe("Start on the card, through the chat", () => {
  it("saves our words, runs the first check without the model, and can't be sent twice", async () => {
    const { t, req, send } = await setup([3100]);
    const id = await t.proposed();
    const res = await send({ text: "", standingOrder: { id, start: true } });
    expect(res.status).toBe(200);
    const stream = await res.text();
    expect(stream).toContain("Started. Uniswap Price checks it every 10 minutes");
    expect(stream).toContain('"type":"answer"');
    expect(t.requests).toHaveLength(0); // no model call
    const chat = (await (await req(`/chats/${t.chat.id}`)).json()) as {
      messages: { role: string; text: string; cards: { type: string }[] }[];
    };
    expect(chat.messages.map((m) => [m.role, m.text.slice(0, 30)])).toEqual([
      ["user", "Start the standing order: ETH "],
      ["assistant", "Started. Uniswap Price checks "],
    ]);
    expect(chat.messages[1]?.cards.map((c) => c.type)).toEqual(["answer"]);
    const again = await send({ text: "", standingOrder: { id, start: true } });
    expect(again.status).toBe(409);
    expect(t.asked).toHaveLength(1);
  });

  it("someone else's order can't be started from my chat or theirs", async () => {
    const { t, send } = await setup();
    const id = await t.proposed();
    const [other] = await t.db.insert(users).values({ isDemo: true }).returning();
    const theirs = `${SESSION_COOKIE}=${await createSession(t.db, other?.id ?? "")}`;
    expect((await send({ text: "", standingOrder: { id, start: true } }, theirs)).status).toBe(404);
    expect(t.asked).toHaveLength(0);
  });
});

describe("standing order routes", () => {
  it("list, read, stop and resume: owner only; Stop is immediate", async () => {
    const { t, req } = await setup();
    const id = await t.proposed();
    expect((await req("/standing-orders")).status).toBe(200);
    const none = (await (await req("/standing-orders")).json()) as { orders: unknown[] };
    expect(none.orders).toHaveLength(0); // a proposal isn't listed until it starts
    await t.answer(id);
    const list = (await (await req("/standing-orders")).json()) as {
      orders: Record<string, unknown>[];
    };
    expect(list.orders[0]).toMatchObject({
      id,
      status: "active",
      runs: 1,
      spentUnits: "2000",
      lastValue: "1 ETH = 3,100.00 USDC",
      lastPayTx: "0.0.5@1700000000.1",
      schedule: "every 10 minutes",
      nextRunAt: "2026-12-05T10:10:00.000Z",
    });
    expect((await req(`/standing-orders/${id}`)).status).toBe(200);
    expect((await req(`/standing-orders/${id}/resume`, { method: "POST" })).status).toBe(409);

    const [other] = await t.db.insert(users).values({ isDemo: true }).returning();
    const theirs = `${SESSION_COOKIE}=${await createSession(t.db, other?.id ?? "")}`;
    expect((await req(`/standing-orders/${id}`, { as: theirs })).status).toBe(404);
    expect((await req(`/standing-orders/${id}/stop`, { method: "POST", as: theirs })).status).toBe(
      404,
    );
    expect((await req("/standing-orders", { as: "" })).status).toBe(401);

    const stopped = (await (
      await req(`/standing-orders/${id}/stop`, { method: "POST" })
    ).json()) as {
      status: string;
      why: string;
      nextRunAt: string | null;
    };
    expect(stopped).toMatchObject({ status: "stopped", why: "Stopped by you.", nextRunAt: null });
  });
});
