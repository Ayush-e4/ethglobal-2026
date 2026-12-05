import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../db/client";
import { alertChannels, chats, hires, quotes, users } from "../db/schema";
import { hireRatings } from "../market/ratings";
import { testDb } from "../test/db";
import { fakeTopic } from "../test/topic";
import { liveHires } from "./live-hires";
import { telegramAlerts } from "./telegram";

type Call = { method: string; body: Record<string, unknown> };
type Row = { text: string; callback_data?: string; url?: string; style?: string }[];

async function setup(o: { photoFails?: boolean; image?: string | null } = {}) {
  const db: Db = await testDb();
  const calls: Call[] = [];
  let id = 100;
  const fetchImpl = (async (url: string, init: { body: string }) => {
    const method = url.split("/").at(-1) ?? "";
    calls.push({ method, body: JSON.parse(init.body) });
    if (method === "sendPhoto" && o.photoFails)
      return Response.json({ ok: false, description: "wrong file" });
    return Response.json({ ok: true, result: { message_id: ++id } });
  }) as unknown as typeof fetch;
  const t = telegramAlerts(db, "123:test", fetchImpl);
  const [user] = await db.insert(users).values({}).returning();
  if (!user) throw new Error("no user");
  await db.insert(alertChannels).values({ userId: user.id, telegramChatId: "42" });
  const [chat] = await db.insert(chats).values({ userId: user.id, title: "Goa" }).returning();
  if (!chat) throw new Error("no chat");
  const key = `0x${"ab".repeat(32)}`;
  await db.insert(quotes).values({
    key,
    chatId: chat.id,
    agentName: "PriceGuard",
    agentAddress: `0x${"11".repeat(20)}`,
    endpoint: "http://localhost:8802",
    feeUnits: 50_000n,
    summary: "Park Inn · 20–22 Dec",
    image: o.image === undefined ? "https://photos.example/park-inn.jpg" : o.image,
    expiresAt: new Date(),
  });
  let clock = Date.parse("2026-11-06T05:00:00Z");
  const [hire] = await db
    .insert(hires)
    .values({
      chatId: chat.id,
      userId: user.id,
      quoteKey: key,
      agentName: "PriceGuard",
      title: "Park Inn · 20–22 Dec",
      feeUnits: 50_000n,
      status: "held",
      escrowId: `0x${"e5".repeat(32)}`,
      payTx: "0.0.11328382@1793936488.549097829",
      undoUntil: new Date(clock + 60_000),
    })
    .returning();
  if (!hire) throw new Error("no hire");
  const cancelled: string[] = [];
  const reported: string[] = [];
  const topic = fakeTopic();
  const posted = topic.messages; // what went on the market's public topic
  const ratings = hireRatings(db, { pub: topic.pub });
  const live = liveHires({
    db,
    t,
    appOrigin: "http://localhost:3000",
    cancel: async (_u, _c, hireId) => {
      cancelled.push(hireId);
      await db.update(hires).set({ status: "cancelled" }).where(eq(hires.id, hireId));
    },
    ratings,
    dispute: async (_u, _c, hireId, reason) => {
      reported.push(`${hireId}:${reason}`);
      await db.update(hires).set({ status: "disputed" }).where(eq(hires.id, hireId));
    },
    now: () => clock,
    log: () => {},
  });
  const set = (changes: Partial<typeof hire>) =>
    db.update(hires).set(changes).where(eq(hires.id, hire.id));
  const rows = (c?: Call) =>
    ((c?.body.reply_markup as { inline_keyboard: Row[] }) ?? { inline_keyboard: [] })
      .inline_keyboard;
  const tap = (data: string, chatId = 42) =>
    live.onCallback({
      id: "cb1",
      data,
      from: { id: chatId },
      message: { chat: { id: chatId, type: "private" }, message_id: 101 },
    });
  return {
    db,
    live,
    hire,
    user,
    calls,
    cancelled,
    reported,
    posted,
    set,
    rows,
    tap,
    later: (ms: number) => {
      clock += ms;
    },
  };
}

describe("a hire, live in Telegram", () => {
  it("one message with the hotel's photo, an Undo button and the payment", async () => {
    const { live, hire, calls, rows } = await setup();
    await live.show(hire.id);
    expect(calls).toHaveLength(1);
    const [sent] = calls;
    expect(sent?.method).toBe("sendPhoto");
    expect(sent?.body).toMatchObject({
      chat_id: "42",
      photo: "https://photos.example/park-inn.jpg",
      parse_mode: "HTML",
    });
    expect(sent?.body.caption).toMatch(/^<b>Park Inn · 20–22 Dec<\/b>\nPriceGuard · fee 0.05 USDC/);
    expect(sent?.body.caption).toMatch(/You can undo until \d\d:\d\d:\d\d/);
    expect(rows(sent)).toEqual([
      [{ text: "↩ Undo", callback_data: `undo:${hire.id}`, style: "danger" }],
      [
        {
          text: "Payment",
          url: "https://hashscan.io/testnet/transaction/0.0.11328382@1793936488.549097829",
        },
      ],
    ]); // no "Open chat": Telegram refuses localhost links
  });

  it("edited in place as the hire moves on, and left alone when nothing changed", async () => {
    const { live, hire, calls, set, rows, later } = await setup();
    await live.show(hire.id);
    await live.show(hire.id);
    expect(calls).toHaveLength(1); // nothing changed
    later(61_000); // the undo window is over
    await live.show(hire.id);
    expect(calls.at(-1)?.method).toBe("editMessageCaption");
    expect(calls.at(-1)?.body.caption).toMatch(/PriceGuard is working on it now/);
    expect(
      rows(calls.at(-1))
        .flat()
        .some((b) => b.text === "↩ Undo"),
    ).toBe(false);
    await set({ status: "delivered", bookingRef: "LiugdfvpL", watchNote: "Saved ₹800 · 1 rebook" });
    await live.show(hire.id);
    expect(calls.at(-1)?.body).toMatchObject({ message_id: 101 });
    expect(calls.at(-1)?.body.caption).toMatch(
      /Done, reference <code>LiugdfvpL<\/code>[\s\S]*📉 Saved ₹800/,
    );
    expect(rows(calls.at(-1))[0]?.map((b) => b.text)).toEqual(["1★", "2★", "3★", "4★", "5★"]);
  });

  it("Undo from Telegram works only from the owner's linked chat", async () => {
    const { live, hire, calls, cancelled, tap } = await setup();
    await live.show(hire.id);
    await tap(`undo:${hire.id}`, 99);
    expect(cancelled).toHaveLength(0);
    expect(calls.at(-1)).toMatchObject({
      method: "answerCallbackQuery",
      body: { show_alert: true },
    });
    await tap(`undo:${hire.id}`);
    expect(cancelled).toEqual([hire.id]);
    expect(
      calls.find(
        (c) => c.method === "answerCallbackQuery" && c.body.text === "Undone: nothing was done.",
      ),
    ).toBeTruthy();
    expect(calls.at(-1)?.body.caption).toMatch(/↩ Undone/);
  });

  it("Undo is refused for another person's tap, or in a group, even in the linked chat", async () => {
    const { live, hire, cancelled } = await setup();
    await live.show(hire.id);
    const data = `undo:${hire.id}`;
    const chat = (type: string) => ({ chat: { id: 42, type }, message_id: 101 });
    await live.onCallback({ id: "a", data, from: { id: 7 }, message: chat("private") });
    await live.onCallback({ id: "b", data, from: { id: 42 }, message: chat("supergroup") });
    await live.onCallback({ id: "c", data, message: chat("private") });
    expect(cancelled).toHaveLength(0);
  });

  it("rating from Telegram: the buyer of a delivered hire, on its public record", async () => {
    const { live, hire, calls, posted, set, rows, tap } = await setup();
    await set({ status: "held" });
    await live.show(hire.id);
    await tap(`rate:${hire.id}:5`);
    expect(posted).toHaveLength(0); // not before the job is done
    expect(calls.at(-1)?.body.text).toMatch(/can't be rated/);
    await set({ status: "released", bookingRef: "LiugdfvpL" });
    await tap(`rate:${hire.id}:5`);
    await vi.waitFor(() => expect(posted[0]).toMatchObject({ type: "rating", score: 5 }));
    const last = calls.at(-1);
    expect(last?.body.caption).toMatch(/You rated PriceGuard 5\/5/);
    expect(rows(last)[0]?.[4]).toMatchObject({ text: "5★", style: "success" });
  });

  it("no photo, or one Telegram can't load: a text message, edited as text", async () => {
    const { live, hire, calls, later } = await setup({ photoFails: true });
    await live.show(hire.id);
    expect(calls.map((c) => c.method)).toEqual(["sendPhoto", "sendMessage"]);
    later(61_000);
    await live.show(hire.id);
    expect(calls.at(-1)?.method).toBe("editMessageText");
  });

  it("nothing goes out without a linked Telegram chat", async () => {
    const { db, live, hire, user, calls } = await setup();
    await db
      .update(alertChannels)
      .set({ telegramChatId: null })
      .where(eq(alertChannels.userId, user.id));
    await live.show(hire.id);
    expect(calls).toHaveLength(0);
  });

  it("after delivery, a problem can be reported from the message, while the review is open", async () => {
    const { live, hire, calls, reported, set, rows, tap, later } = await setup();
    await set({
      status: "delivered",
      bookingRef: "R1",
      reviewUntil: new Date(Date.parse("2026-11-06T05:15:00Z")),
    });
    await live.show(hire.id);
    const report = rows(calls.at(-1))
      .flat()
      .find((b) => b.text === "⚠️ Report a problem");
    expect(report?.callback_data).toBe(`rp:${hire.id}`);
    await tap(`rp:${hire.id}`); // the reasons, in place of the buttons
    const reasons = calls.filter((c) => c.method === "editMessageReplyMarkup").at(-1);
    expect(rows(reasons).map((r) => r[0]?.text)).toEqual([
      "They can't find my job",
      "Wrong details or result",
      "Something else",
      "Back",
    ]);
    await tap(`rr:${hire.id}:wrong_details`);
    expect(reported).toEqual([`${hire.id}:wrong_details`]);
    expect(calls.at(-1)?.body.caption).toMatch(
      /You reported a problem: the fee is frozen on Hedera/,
    );
    // Once the review is over, there's no button to report with.
    await set({ status: "delivered" });
    later(20 * 60_000);
    await live.show(hire.id);
    expect(
      rows(calls.at(-1))
        .flat()
        .some((b) => b.text === "⚠️ Report a problem"),
    ).toBe(false);
  });
});
