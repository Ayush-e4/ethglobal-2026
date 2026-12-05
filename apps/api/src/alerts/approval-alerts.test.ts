import { eq } from "drizzle-orm";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { alertChannels, hires, marketAgents } from "../db/schema";
import { browseApprovals } from "../hiring/approvals";
import { AGENT, ESCROW, setup } from "../live/fixture";
import { approvalAlerts } from "./approval-alerts";
import { telegramAlerts } from "./telegram";

const JOB = `http://localhost:8807/jobs/${ESCROW}`;
type Call = { method: string; body: Record<string, unknown> };

async function world(o: { appOrigin?: string } = {}) {
  const s = await setup("held");
  await s.db
    .update(marketAgents)
    .set({ skill: "browse", name: "Browse" })
    .where(eq(marketAgents.address, AGENT));
  await s.db.update(hires).set({ jobUrl: JOB, agentName: "Browse" }).where(eq(hires.id, s.hire.id));
  await s.db.insert(alertChannels).values({ userId: s.user.id, telegramChatId: "42" });
  const log = {
    events: [
      {
        seq: 1,
        at: 1_800_000_000_000,
        type: "approval_request",
        id: "aaaaaaaaaaaa",
        what: 'Press "Send" on https://example.org/contact',
        url: "https://example.org/contact",
      },
    ] as Record<string, unknown>[],
    waiting: [{ id: "aaaaaaaaaaaa" }] as { id: string }[],
  };
  const posts: unknown[] = [];
  const agent = (async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(init.body ?? "{}"));
      log.waiting = [];
      log.events.push({
        seq: 2,
        at: 2,
        type: "approval",
        id: "aaaaaaaaaaaa",
        decision: "approved",
      });
      return Response.json({ ok: true });
    }
    return url.endsWith("/steps")
      ? Response.json({ ...log, done: false })
      : new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  const calls: Call[] = [];
  const tg = (async (url: string, init: { body: string }) => {
    calls.push({ method: url.split("/").at(-1) ?? "", body: JSON.parse(init.body) });
    return Response.json({ ok: true, result: { message_id: 7 } });
  }) as unknown as typeof fetch;
  const t = telegramAlerts(s.db, "123:test", tg);
  // A fresh look every time: this clock moves on by itself.
  let clock = 0;
  const approvals = browseApprovals({
    db: s.db,
    concierge: privateKeyToAccount(generatePrivateKey()),
    fetchImpl: agent,
    now: () => (clock += 5000),
  });
  const alerts = approvalAlerts({
    db: s.db,
    t,
    approvals,
    appOrigin: o.appOrigin ?? "https://shikigami.app",
    log: () => {},
  });
  return { ...s, alerts, calls, posts, log };
}

describe("Telegram: a browsing agent asks for your OK", () => {
  it("sends one message with Approve and Decline, once", async () => {
    const { alerts, calls, hire } = await world();
    await alerts.show(hire.id);
    await alerts.show(hire.id);
    const sent = calls.filter((c) => c.method === "sendMessage");
    expect(sent).toHaveLength(1);
    const body = sent[0]?.body as {
      chat_id: string;
      text: string;
      reply_markup: { inline_keyboard: { text: string; callback_data?: string; url?: string }[][] };
    };
    expect(body.chat_id).toBe("42");
    expect(body.text).toContain("Browse is waiting for your OK");
    expect(body.text).toContain("example.org");
    expect(body.reply_markup.inline_keyboard[0]?.map((b) => b.callback_data)).toEqual([
      `ap:${hire.id}:aaaaaaaaaaaa:y`,
      `ap:${hire.id}:aaaaaaaaaaaa:n`,
    ]);
    expect(body.reply_markup.inline_keyboard[1]?.[0]?.url).toContain(`/chat/${hire.chatId}`);
    expect(`ap:${hire.id}:aaaaaaaaaaaa:y`.length).toBeLessThanOrEqual(64);
  });

  it("a tap sends the signed answer, closes the message, and tells the chat", async () => {
    const { alerts, calls, hire, posts } = await world();
    await alerts.show(hire.id);
    await alerts.onCallback({
      id: "cb1",
      data: `ap:${hire.id}:aaaaaaaaaaaa:y`,
      from: { id: 42 },
      message: { chat: { id: 42, type: "private" }, message_id: 7 },
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ approve: true });
    expect(calls.find((c) => c.method === "answerCallbackQuery")?.body.text).toContain("Approved");
    const edit = calls.find((c) => c.method === "editMessageText");
    expect(edit?.body.text).toContain("You said yes");
  });

  it("answers only from the owner's linked chat", async () => {
    const { alerts, calls, hire, posts } = await world();
    await alerts.show(hire.id);
    await alerts.onCallback({
      id: "cb2",
      data: `ap:${hire.id}:aaaaaaaaaaaa:y`,
      message: { chat: { id: 999 }, message_id: 7 },
    });
    expect(posts).toEqual([]);
    expect(calls.find((c) => c.method === "answerCallbackQuery")?.body.show_alert).toBe(true);
  });

  it("a tap by someone else, or in a group, is refused even from the linked chat id", async () => {
    const { alerts, calls, hire, posts } = await world();
    await alerts.show(hire.id);
    const data = `ap:${hire.id}:aaaaaaaaaaaa:y`;
    const base = { id: "cb3", data };
    // Another member tapping in the linked chat.
    await alerts.onCallback({
      ...base,
      from: { id: 777 },
      message: { chat: { id: 42, type: "private" }, message_id: 7 },
    });
    // The same chat id but a group, or no tapper at all.
    await alerts.onCallback({
      ...base,
      from: { id: 42 },
      message: { chat: { id: 42, type: "group" }, message_id: 7 },
    });
    await alerts.onCallback({
      ...base,
      message: { chat: { id: 42, type: "private" }, message_id: 7 },
    });
    expect(posts).toEqual([]);
    const answers = calls.filter((c) => c.method === "answerCallbackQuery");
    expect(answers).toHaveLength(3);
    expect(answers.every((a) => a.body.show_alert === true)).toBe(true);
  });

  it("does nothing for a hire with no question, and no button to localhost", async () => {
    const quiet = await world();
    quiet.log.events.length = 0;
    await quiet.alerts.show(quiet.hire.id);
    expect(quiet.calls).toEqual([]);
    const local = await world({ appOrigin: "http://localhost:3000" });
    await local.alerts.show(local.hire.id);
    const body = local.calls[0]?.body as { reply_markup: { inline_keyboard: unknown[][] } };
    expect(body.reply_markup.inline_keyboard).toHaveLength(1);
  });
});
