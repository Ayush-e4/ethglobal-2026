import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { followups, messages, openLoops, userSettings } from "../../db/schema";
import { asJson, setupBrain } from "../testkit";
import { fireFollowup } from "./followups";
import { nextOccurrence, parseRrule } from "./rrule";
import { isPrivateAddress, safeGet } from "./safe-fetch";
import { isQuiet } from "./time";
import { checkWatch } from "./watch";

type T = Awaited<ReturnType<typeof setupBrain>>;
const deps = (t: T) => ({
  db: t.db,
  luna: t.luna,
  queue: t.queue,
  notify: async (userId: string, chatId: string, text: string) => {
    t.told.push({ userId, chatId, text });
    return true;
  },
  now: () => new Date("2026-12-05T10:00:00Z"),
});

async function checkIn(t: T, over: Partial<typeof openLoops.$inferInsert> = {}) {
  const [loop] = await t.db
    .insert(openLoops)
    .values({
      userId: t.user.id,
      chatId: t.chat.id,
      kind: "commitment",
      title: "Send the report",
      consent: "accepted",
      ...over,
    })
    .returning();
  if (!loop) throw new Error("no loop");
  const f = await t.brain.loops.scheduleFollowup(
    loop,
    "check_in",
    new Date("2026-12-05T09:00:00Z"),
  );
  if (!f) throw new Error("no followup");
  return { loop, f };
}
const gate = (send: boolean, confidence: number) =>
  asJson({ send, confidence, reason: "r", draft: send ? "How did the report go?" : null });

describe("reminders", () => {
  it("fire as an assistant message flagged as unprompted, and repeat by their rule", async () => {
    const t = await setupBrain();
    const loop = await t.brain.loops.createReminder(t.user.id, t.chat.id, {
      title: "Call mum",
      dueAt: new Date("2026-12-05T10:30:00Z"),
      rrule: "FREQ=DAILY",
    });
    if ("error" in loop) throw new Error(loop.error);
    const [f] = await t.db.select().from(followups);
    expect(f?.status).toBe("scheduled");
    expect((await fireFollowup(deps(t), f?.id ?? "")).toString()).toBe("reminder_sent");
    const [m] = await t.db.select().from(messages);
    expect(m).toMatchObject({ role: "assistant", followup: true, text: "Reminder: Call mum" });
    expect(t.told[0]?.text).toContain("Call mum"); // and Telegram, if linked
    const [next] = await t.db.select().from(openLoops).where(eq(openLoops.id, loop.id));
    expect(next?.dueAt?.toISOString()).toBe("2026-12-06T10:30:00.000Z");
    expect(
      (await t.db.select().from(followups)).filter((x) => x.status === "scheduled"),
    ).toHaveLength(1);
  });

  it("refuses the past, a bad repeat rule, and fires nothing for a finished loop", async () => {
    const t = await setupBrain();
    expect(
      await t.brain.loops.createReminder(t.user.id, null, {
        title: "x",
        dueAt: new Date("2020-01-01T00:00:00Z"),
      }),
    ).toMatchObject({ error: expect.stringContaining("past") });
    expect(
      await t.brain.loops.createReminder(t.user.id, null, {
        title: "x",
        dueAt: new Date("2026-12-06T00:00:00Z"),
        rrule: "FREQ=HOURLY",
      }),
    ).toMatchObject({ error: expect.stringContaining("repeat") });
    const loop = await t.brain.loops.createReminder(t.user.id, null, {
      title: "y",
      dueAt: new Date("2026-12-06T00:00:00Z"),
    });
    if ("error" in loop) throw new Error(loop.error);
    await t.brain.loops.update(t.user.id, loop.id, "done");
    const [f] = await t.db.select().from(followups);
    expect(f?.status).toBe("cancelled");
    expect(await fireFollowup(deps(t), f?.id ?? "")).toBe("gone");
  });

  it("rrule subset and quiet hours", () => {
    expect(parseRrule("FREQ=WEEKLY;INTERVAL=2")).toEqual({ freq: "WEEKLY", interval: 2 });
    expect(parseRrule("FREQ=DAILY;BYDAY=MO")).toBeNull();
    expect(
      nextOccurrence(
        { freq: "MONTHLY", interval: 1 },
        new Date("2026-01-31T09:00:00Z"),
        new Date("2026-02-01T00:00:00Z"),
      ).getUTCMonth(),
    ).toBeGreaterThan(0);
    expect(isQuiet(new Date("2026-12-05T23:30:00Z"), "UTC", "22:00", "08:00")).toBe(true);
    expect(isQuiet(new Date("2026-12-05T12:00:00Z"), "UTC", "22:00", "08:00")).toBe(false);
    expect(isQuiet(new Date("2026-12-05T18:00:00Z"), "Asia/Kolkata", "22:00", "08:00")).toBe(true); // 23:30 IST
  });
});

describe("check-ins follow the rules", () => {
  it("send only above 0.7 confidence, and say so in the chat", async () => {
    const t = await setupBrain([gate(true, 0.6), gate(true, 0.9)]);
    const a = await checkIn(t);
    expect(await fireFollowup(deps(t), a.f.id)).toBe("gate_declined");
    const b = await checkIn(t, { title: "Another thing" });
    expect(await fireFollowup(deps(t), b.f.id)).toBe("sent");
    const [m] = await t.db.select().from(messages).where(eq(messages.followup, true));
    expect(m?.text).toBe("How did the report go?");
    const [l] = await t.db.select().from(openLoops).where(eq(openLoops.id, b.loop.id));
    expect(l).toMatchObject({ nudgeCount: 1 });
  });

  it("need consent; inferred loops are never nudged", async () => {
    const t = await setupBrain();
    const { f } = await checkIn(t, { consent: "inferred" });
    expect(await fireFollowup(deps(t), f.id)).toBe("no_consent");
    expect(t.requests).toHaveLength(0);
  });

  it("proactive off, quiet hours (waits), and the daily cap", async () => {
    const off = await setupBrain();
    await off.db.insert(userSettings).values({ userId: off.user.id, proactiveLevel: "off" });
    expect(await fireFollowup(deps(off), (await checkIn(off)).f.id)).toBe("proactive_off");

    const quiet = await setupBrain([gate(true, 0.9)]);
    await quiet.db
      .insert(userSettings)
      .values({ userId: quiet.user.id, quietStart: "09:00", quietEnd: "11:00", timezone: "UTC" });
    const q = await checkIn(quiet);
    expect(await fireFollowup(deps(quiet), q.f.id)).toBe("quiet_hours");
    const [again] = await quiet.db.select().from(followups).where(eq(followups.id, q.f.id));
    expect(again?.status).toBe("scheduled");
    expect(again?.scheduledFor.getTime()).toBeGreaterThanOrEqual(
      new Date("2026-12-05T11:00:00Z").getTime(),
    );

    const cap = await setupBrain([gate(true, 0.9), gate(true, 0.9), gate(true, 0.9)]);
    const outcomes = [];
    for (let i = 0; i < 3; i++)
      outcomes.push(await fireFollowup(deps(cap), (await checkIn(cap, { title: `t${i}` })).f.id));
    expect(outcomes).toEqual(["sent", "sent", "daily_cap"]); // max 2 a day
  });

  it("an exact-time reminder bypasses quiet hours and the cap", async () => {
    const t = await setupBrain();
    await t.db.insert(userSettings).values({
      userId: t.user.id,
      quietStart: "09:00",
      quietEnd: "11:00",
      timezone: "UTC",
      maxNudgesPerDay: 0,
    });
    const loop = await t.brain.loops.createReminder(t.user.id, t.chat.id, {
      title: "Take the pills",
      dueAt: new Date("2026-12-05T10:05:00Z"),
    });
    if ("error" in loop) throw new Error(loop.error);
    const [f] = await t.db.select().from(followups);
    expect(await fireFollowup(deps(t), f?.id ?? "")).toBe("reminder_sent");
  });

  it("a cooldown follows each nudge, doubling when ignored; three nudges at most", async () => {
    const t = await setupBrain([gate(true, 0.9)]);
    const { loop, f } = await checkIn(t, {
      nudgeCount: 1,
      lastNudgedAt: new Date("2026-12-04T10:00:00Z"),
    });
    // 24 h since the last nudge: inside the 48 h cooldown (and unanswered, so doubled to 96 h).
    expect(await fireFollowup(deps(t), f.id)).toBe("cooldown");
    const [l] = await t.db.select().from(openLoops).where(eq(openLoops.id, loop.id));
    expect(l?.ignoredCount).toBe(1);
    const [again] = await t.db.select().from(followups).where(eq(followups.id, f.id));
    expect(again?.scheduledFor.toISOString()).toBe("2026-12-08T10:00:00.000Z");
    const last = await checkIn(t, { title: "third", nudgeCount: 3 });
    expect(await fireFollowup(deps(t), last.f.id)).toBe("nudge_limit");
  });
});

describe("watching a page", () => {
  const page = (html: string) => ({
    fetchImpl: (async () =>
      new Response(html, { headers: { "content-type": "text/html" } })) as unknown as typeof fetch,
    resolve: async () => ["93.184.216.34"],
  });

  it("sets a baseline, ignores no change, gates a change, and alerts through the follow-up rules", async () => {
    const t = await setupBrain([
      asJson({
        send: true,
        confidence: 0.9,
        reason: "price dropped",
        draft: "The price dropped to $40.",
      }),
    ]);
    const loop = await t.brain.loops.createWatch(t.user.id, t.chat.id, {
      url: "https://shop.example/item",
      what: "the price",
      every: "1h",
    });
    if ("error" in loop) throw new Error(loop.error);
    const w = (html: string) => ({ ...deps(t), ...page(html) });
    expect(await checkWatch(w("<p>Price $50</p>"), loop.id)).toBe("baseline");
    expect(await checkWatch(w("<p>Price $50</p>"), loop.id)).toBe("unchanged");
    expect(t.requests).toHaveLength(0); // no model call without a change
    expect(await checkWatch(w("<p>Price $40</p>"), loop.id)).toBe("alert");
    await t.drain("followup.fire");
    const [m] = await t.db.select().from(messages).where(eq(messages.followup, true));
    expect(m?.text).toBe("The price dropped to $40.");
  });

  it("never fetches private addresses, and gives up on a page that keeps failing", async () => {
    expect(isPrivateAddress("10.0.0.5")).toBe(true);
    expect(isPrivateAddress("127.0.0.1")).toBe(true);
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("::1")).toBe(true);
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    expect(
      await safeGet("http://localhost:8787/x", { resolve: async () => ["127.0.0.1"] }),
    ).toEqual({ error: "address not allowed" });
    expect(await safeGet("http://169.254.169.254/latest")).toEqual({
      error: "address not allowed",
    });
    const t = await setupBrain();
    const loop = await t.brain.loops.createWatch(t.user.id, null, {
      url: "https://gone.example/",
      what: "x",
      every: "1h",
    });
    if ("error" in loop) throw new Error(loop.error);
    const bad = {
      ...deps(t),
      fetchImpl: (async () => new Response("no", { status: 500 })) as unknown as typeof fetch,
      resolve: async () => ["93.184.216.34"],
    };
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await checkWatch(bad, loop.id));
    expect(results.at(-1)).toBe("gave_up");
  });
});
