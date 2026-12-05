import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { messages, standingOrders, standingRuns } from "../../db/schema";
import { claimStanding } from "./answer";
import { runStandingTick } from "./notify";
import { setupStanding } from "./testkit";
import { tick } from "./tick";

type T = Awaited<ReturnType<typeof setupStanding>>;
const order = async (t: T, id: string) => {
  const [o] = await t.db.select().from(standingOrders).where(eq(standingOrders.id, id));
  if (!o) throw new Error("no order");
  return o;
};
const ticks = (t: T) => t.jobs.filter((j) => j.name === "standing.tick");
/** Moves the clock to the order's next tick and runs it, as the worker would. */
const next = async (t: T, id: string) => {
  const o = await order(t, id);
  if (!o.nextRunAt) throw new Error("nothing due");
  t.setNow(o.nextRunAt);
  return runStandingTick(t.kit.deps, id, o.nextRunAt.toISOString());
};
const proactive = async (t: T) =>
  (await t.db.select().from(messages)).filter((m) => m.followup && m.role === "assistant");

describe("consent: a standing order is only proposed", () => {
  it("shows a card with the terms; nothing is paid or queued until Start", async () => {
    const t = await setupStanding();
    const out = await t.create();
    expect(out.isError).toBeFalsy();
    expect(out.result).toContain("Nothing runs or is paid until they tap Start");
    expect(out.card).toMatchObject({
      type: "standing_order",
      title: "ETH below 3,000 USDC",
      agentName: "Uniswap Price",
      schedule: "every 10 minutes",
      condition: "Tells you once when Price is below 3,000, then stops.",
      feeUnits: "2000",
      maxRuns: 10,
      budgetUnits: "20000",
    });
    const id = out.card?.type === "standing_order" ? out.card.id : "";
    const o = await order(t, id);
    expect(o).toMatchObject({ status: "proposed", runs: 0, nextRunAt: null });
    expect(o.input).toEqual({ base: "ETH", quote: "USDC" });
    expect(ticks(t)).toHaveLength(0);
    // A job for it anyway (forged, or a bug) does nothing before Start.
    const forged = await tick(t.kit.deps, id, new Date().toISOString());
    expect(forged.out).toEqual({ kind: "skipped", why: "inactive" });
    expect(t.asked).toHaveLength(0);
  });

  it("is refused in a reply that read the web, a file or a connected tool", async () => {
    const t = await setupStanding();
    const out = await t.create({}, true);
    expect(out).toMatchObject({ isError: true });
    expect(out.result).toContain("Not done: this reply read the web");
    expect(await t.db.select().from(standingOrders)).toHaveLength(0);
  });

  it("Not now declines it, and a declined card can't be started", async () => {
    const t = await setupStanding();
    const id = await t.proposed();
    expect((await t.answer(id, false)).text).toBe("OK, I won't start it.");
    expect((await order(t, id)).status).toBe("declined");
    expect((await claimStanding(t.db, t.user.id, t.chat.id, { id, start: true })).expired).toBe(
      true,
    );
    expect((await t.answer(id)).text).toContain("has ended");
    expect(t.asked).toHaveLength(0);
  });

  it("a card more than an hour old can't be started", async () => {
    const t = await setupStanding();
    const id = await t.proposed();
    t.setNow(new Date((await order(t, id)).createdAt.getTime() + 61 * 60_000));
    expect((await t.answer(id)).text).toContain("more than an hour old");
    expect(t.asked).toHaveLength(0);
  });
});

describe("running", () => {
  it("Start runs the first check at once, then on schedule; the alert tells once and stops", async () => {
    const t = await setupStanding({ prices: [3100, 3050, 2950] });
    const id = await t.proposed();
    const started = await t.answer(id);
    expect(started.text).toContain("Started. Uniswap Price checks it every 10 minutes");
    expect(started.text).toContain("Right now: 1 ETH = 3,100.00 USDC.");
    expect(started.cards[0]).toMatchObject({ type: "answer", payTx: "0.0.5@1700000000.1" });
    expect(t.events.map((e) => e.type)).toEqual(["text", "card"]);
    const o = await order(t, id);
    expect(o).toMatchObject({ status: "active", runs: 1, spentUnits: 2000n, lastValue: 3100 });
    expect(o.nextRunAt?.toISOString()).toBe("2026-12-05T10:10:00.000Z");
    expect(ticks(t).map((j) => j.data.at)).toEqual(["2026-12-05T10:10:00.000Z"]);

    expect(await next(t, id)).toBe("paid"); // 3,050: nothing to say
    expect(await proactive(t)).toHaveLength(0);
    expect(await next(t, id)).toBe("paid"); // 2,950: below 3,000
    const [said] = await proactive(t);
    expect(said?.text).toContain("ETH below 3,000 USDC: 1 ETH = 2,950.00 USDC, below 3,000.");
    expect(said?.text).toContain("https://hashscan.io/testnet/transaction/0.0.5@1700000000.3");
    expect(said?.text).toContain("has stopped (3 runs, 0.006 test USDC in all)");
    expect(said?.cards[0]).toMatchObject({ type: "answer", feeUnits: "2000" });
    expect(t.told.at(-1)?.text).toContain("below 3,000"); // and Telegram, if linked
    expect(await order(t, id)).toMatchObject({ status: "done", why: "condition", nextRunAt: null });
    const left = ticks(t).at(-1)?.data.at as string;
    expect((await tick(t.kit.deps, id, left)).out.kind).toBe("skipped");
    expect(t.asked).toHaveLength(3);
  });

  it("an alert already true on the first check tells at Start and stops", async () => {
    const t = await setupStanding({ prices: [2900] });
    const started = await t.answer(await t.proposed());
    expect(started.text).toContain("1 ETH = 2,900.00 USDC, below 3,000.");
    expect(started.text).toContain("That was the alert you asked for");
    expect((await t.db.select().from(standingOrders))[0]?.status).toBe("done");
  });

  it("a digest reports every run, in the chat it was made in", async () => {
    const t = await setupStanding({ prices: [9.5, 9.7] });
    const id = await t.proposed({ condition: "always", threshold: null, every_minutes: 60 });
    await t.answer(id);
    expect(await next(t, id)).toBe("paid");
    const [said] = await proactive(t);
    expect(said).toMatchObject({ chatId: t.chat.id, followup: true });
    expect(said?.text).toContain("ETH below 3,000 USDC: 1 ETH = 9.70 USDC.");
  });

  it("a retried or duplicate job for the same tick pays once", async () => {
    const t = await setupStanding({ prices: [3100] });
    const id = await t.proposed();
    await t.answer(id);
    const due = (await order(t, id)).nextRunAt as Date;
    t.setNow(due);
    const both = await Promise.all([
      tick(t.kit.deps, id, due.toISOString()),
      tick(t.kit.deps, id, due.toISOString()),
    ]);
    expect(both.map((b) => b.out.kind).sort()).toEqual(["paid", "skipped"]);
    expect((await tick(t.kit.deps, id, due.toISOString())).out).toEqual({
      kind: "skipped",
      why: "stale",
    });
    expect(t.asked).toHaveLength(2); // Start's run and this one
    const runs = await t.db.select().from(standingRuns).where(eq(standingRuns.dueAt, due));
    expect(runs).toHaveLength(1);
  });
});

describe("limits, enforced in code", () => {
  it("stops by itself after max_runs, telling the person", async () => {
    const t = await setupStanding();
    const id = await t.proposed({ max_runs: 2 });
    await t.answer(id);
    expect(await next(t, id)).toBe("paid");
    expect(await order(t, id)).toMatchObject({ status: "done", why: "max_runs", runs: 2 });
    expect((await proactive(t))[0]?.text).toContain("ran as many times as you allowed");
  });

  it("stops when its budget can't pay another run", async () => {
    const t = await setupStanding();
    const id = await t.proposed({ budget_usdc: 0.005, max_runs: 100 });
    await t.answer(id);
    await next(t, id);
    expect(await order(t, id)).toMatchObject({ status: "done", why: "budget", spentUnits: 4000n });
    expect(t.asked).toHaveLength(2);
  });

  it("stops at its end date without paying", async () => {
    const t = await setupStanding();
    const id = await t.proposed({ ends_at: "2026-12-05T10:30:00Z" });
    await t.answer(id);
    t.setNow(new Date("2026-12-05T10:31:00Z"));
    const at = (await order(t, id)).nextRunAt?.toISOString() as string;
    expect(await runStandingTick(t.kit.deps, id, at)).toBe("ended");
    expect(await order(t, id)).toMatchObject({ status: "done", why: "expired" });
    expect(t.asked).toHaveLength(1);
  });

  it("refuses intervals under 10 minutes, a missing threshold, too big a budget, a sixth order", async () => {
    const t = await setupStanding();
    expect((await t.create({ every_minutes: 5 })).result).toContain("between 10 and 10080");
    expect((await t.create({ threshold: null })).result).toContain("need a threshold");
    expect((await t.create({ budget_usdc: 5 })).result).toContain("at most 1 USDC");
    expect((await t.create({ ends_at: "2027-01-30T00:00:00Z" })).result).toContain("7 days");
    expect((await t.create({ skill: "hotels" })).result).toContain("No lookup agent");
    for (let i = 0; i < 5; i++) await t.answer(await t.proposed({ prices: undefined }));
    expect((await t.create()).result).toContain("already have 5 standing orders");
  });

  it("skips runs past the person's daily cap and says so once", async () => {
    const t = await setupStanding();
    const deps = { ...t.kit.deps, limits: { ...t.kit.deps.limits, perUserDayUnits: 4000n } };
    const id = await t.proposed();
    await t.answer(id, true, deps);
    const run = async () => {
      const o = await order(t, id);
      t.setNow(o.nextRunAt as Date);
      return runStandingTick(deps, id, (o.nextRunAt as Date).toISOString());
    };
    expect(await run()).toBe("paid");
    expect(await run()).toBe("skipped");
    expect(await run()).toBe("skipped");
    const said = await proactive(t);
    expect(said.map((m) => m.text)).toEqual([
      "ETH below 3,000 USDC skipped a run: today's spending cap for standing orders is used up. It carries on tomorrow.",
    ]);
    expect(t.asked).toHaveLength(2);
    expect((await order(t, id)).status).toBe("active");
  });
});
