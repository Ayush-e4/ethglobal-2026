import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { messages, standingOrders, standingRuns, userSettings, users } from "../../db/schema";
import { HireError } from "../../hiring/errors";
import { NeedsLimit } from "../../hiring/limits";
import { sweepStanding } from "./sweep";
import { setupStanding } from "./testkit";
import { tick } from "./tick";

type T = Awaited<ReturnType<typeof setupStanding>>;
const order = async (t: T, id: string) => {
  const [o] = await t.db.select().from(standingOrders).where(eq(standingOrders.id, id));
  if (!o) throw new Error("no order");
  return o;
};
const due = async (t: T, id: string) => {
  const o = await order(t, id);
  t.setNow(o.nextRunAt as Date);
  return (o.nextRunAt as Date).toISOString();
};
const proactive = async (t: T) =>
  (await t.db.select().from(messages)).filter((m) => m.followup).map((m) => m.text);
const limitCard = (id: string) =>
  new NeedsLimit({
    type: "limit",
    agentName: "Uniswap Price",
    payee: "0x00000000000000000000000000000000000000c1",
    budgetUnits: "20000",
    capUnits: "5000",
    hours: 24,
    reply: id,
  });

describe("stopping", () => {
  it("is immediate, by the assistant's tool: a stopped order never runs again", async () => {
    const t = await setupStanding();
    const id = await t.proposed();
    await t.answer(id);
    const at = await due(t, id);
    const out = await t.brain.deps.standing?.store.stop(t.user.id, id);
    expect(out?.status).toBe("stopped");
    const viaTool = await import("../tools-run").then((m) =>
      m.callTool(t.brain.deps, t.turn(), "stop_standing_order", JSON.stringify({ id })),
    );
    expect(viaTool.result).toContain("Stopped: ETH below 3,000 USDC (1 runs");
    expect((await tick(t.kit.deps, id, at)).out).toEqual({ kind: "skipped", why: "inactive" });
    expect(t.asked).toHaveLength(1);
  });

  it("someone else's order can't be stopped, read or started", async () => {
    const t = await setupStanding();
    const id = await t.proposed();
    const other = "00000000-0000-4000-8000-000000000000";
    expect(await t.kit.store.stop(other, id)).toBeNull();
    expect(await t.kit.store.get(other, id)).toBeNull();
    const { claimStanding } = await import("./answer");
    const claim = await claimStanding(t.db, other, t.chat.id, { id, start: true });
    expect(claim.expired).toBe(true);
  });
});

describe("pausing", () => {
  it("after 3 failed checks in a row, telling the person once; nothing is charged; Resume", async () => {
    const t = await setupStanding();
    const id = await t.proposed();
    await t.answer(id);
    t.failWith(new HireError("Uniswap Price: the price feed is down"));
    for (let i = 0; i < 3; i++) await tick(t.kit.deps, id, await due(t, id)).catch(() => null);
    const o = await order(t, id);
    expect(o).toMatchObject({ status: "paused", why: "failures", failures: 3, spentUnits: 2000n });
    // The worker posts the message for the run that paused it (here the tick ran directly).
    t.failWith(null);
    const resumed = await t.kit.store.resume(t.user.id, id);
    expect(resumed).toMatchObject({ status: "active", failures: 0 });
    const job = t.jobs.filter((j) => j.name === "standing.tick").at(-1);
    t.setNow(new Date(String(job?.data.at)));
    expect((await tick(t.kit.deps, id, String(job?.data.at))).out.kind).toBe("paid");
  });

  it("the worker's message for a paused order says why", async () => {
    const t = await setupStanding();
    const id = await t.proposed();
    await t.answer(id);
    t.failWith(new HireError("Uniswap Price: the price feed is down"));
    const { runStandingTick } = await import("./notify");
    for (let i = 0; i < 3; i++) await runStandingTick(t.kit.deps, id, await due(t, id));
    expect(await proactive(t)).toEqual([
      "I paused ETH below 3,000 USDC after 3 failed checks in a row (the last: Uniswap Price: the price feed is down). Nothing was charged for them. You can resume it from its card or in Settings.",
    ]);
  });

  it("with no on-chain limit (a passkey account): the limit card on this order's terms", async () => {
    const t = await setupStanding();
    const id = await t.proposed({ budget_usdc: 0.01, max_runs: 50 });
    t.failWith(limitCard(id));
    const started = await t.answer(id);
    expect(started.text).toContain(
      "To start it, approve its limit with Face ID: up to 0.01 test USDC",
    );
    expect(started.cards[0]).toMatchObject({
      type: "limit",
      payee: "0x00000000000000000000000000000000000000c1",
      budgetUnits: "10000",
      capUnits: "2000",
      standingOrderId: id,
    });
    expect(await order(t, id)).toMatchObject({ status: "paused", why: "needs_limit", runs: 0 });
    t.failWith(null); // approved with Face ID: the card sends Start again
    expect((await t.answer(id)).text).toContain("Started.");
    expect(await order(t, id)).toMatchObject({ status: "active", runs: 1 });
  });
});

describe("quiet hours", () => {
  it("a digest waits until they end; an alert the person asked for doesn't", async () => {
    const t = await setupStanding({ now: new Date("2026-12-05T23:00:00Z") });
    await t.db
      .insert(userSettings)
      .values({ userId: t.user.id, quietStart: "22:00", quietEnd: "07:00", timezone: "UTC" });
    const digest = await t.proposed({ condition: "always", threshold: null, every_minutes: 60 });
    const said = await t.answer(digest);
    expect(said.text).toContain("It's your quiet hours now, so the first report comes at");
    expect((await order(t, digest)).nextRunAt?.toISOString()).toBe("2026-12-06T07:00:00.000Z");
    expect(t.asked).toHaveLength(0);
    const alert = await t.proposed({ prices: undefined });
    expect((await t.answer(alert)).text).toContain("Right now: 1 ETH = 3,100.00 USDC.");
    expect(t.asked).toHaveLength(1);
  });
});

describe("a lost job", () => {
  it("is queued again by the sweep, and still pays only once", async () => {
    const t = await setupStanding();
    const id = await t.proposed();
    await t.answer(id);
    const at = (await order(t, id)).nextRunAt as Date;
    t.jobs.splice(0); // the job is lost (a restart)
    t.setNow(new Date(at.getTime() + 5 * 60_000));
    expect(await sweepStanding(t.kit.deps)).toBe(1);
    expect(t.jobs.map((j) => j.data)).toEqual([{ orderId: id, at: at.toISOString() }]);
    expect((await tick(t.kit.deps, id, at.toISOString())).out.kind).toBe("paid");
    expect((await tick(t.kit.deps, id, at.toISOString())).out.kind).toBe("skipped");
    expect(t.asked).toHaveLength(2);
  });
});

describe("the demo wallet's cap", () => {
  it("spans every demo account's standing orders", async () => {
    const t = await setupStanding();
    const deps = { ...t.kit.deps, limits: { ...t.kit.deps.limits, demoDayUnits: 3000n } };
    const [other] = await t.db.insert(users).values({ isDemo: true }).returning();
    const theirs = await t.proposed();
    await t.db
      .update(standingOrders)
      .set({ userId: other?.id })
      .where(eq(standingOrders.id, theirs));
    await t.db.insert(standingRuns).values({
      orderId: theirs,
      userId: other?.id ?? "",
      dueAt: new Date("2026-12-05T09:00:00Z"),
      status: "paid",
      feeUnits: 2000n,
      createdAt: new Date("2026-12-05T09:00:00Z"),
    });
    const mine = await t.proposed();
    const said = await t.answer(mine, true, deps);
    expect(said.text).toContain("Today's spending cap for standing orders is used up");
    expect(t.asked).toHaveLength(0);
    expect((await order(t, mine)).status).toBe("active");
  });
});
