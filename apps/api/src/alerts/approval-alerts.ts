import { eq } from "drizzle-orm";
import { chatStore } from "../chats/store";
import type { Db } from "../db/client";
import { alertChannels, hires } from "../db/schema";
import { type Approval, answeredNote, type BrowseApprovals } from "../hiring/approvals";
import type { CallbackQuery } from "./live-hires";
import type { TelegramAlerts } from "./telegram";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const text = (a: Approval) =>
  [
    `<b>${esc(a.agentName)} is waiting for your OK</b>`,
    esc(a.what),
    ...(a.site ? [`on ${esc(a.site)}`] : []),
    "",
    "It stops before anything is sent. No answer in time counts as no.",
  ].join("\n");

const closed = (a: Approval) =>
  [
    `<b>${esc(a.agentName)}</b>: ${esc(a.what)}`,
    {
      approved: "✅ You said yes. It went ahead.",
      declined: "❌ You said no. Nothing was sent.",
      expired: "⌛ No answer in time: counted as no. Nothing was sent.",
      pending: "",
    }[a.status],
  ].join("\n");

/**
 * A browsing agent asks before it submits a form or sends a message: here it is on the phone, one
 * message with Approve and Decline (callback `ap:<hire>:<question>:y|n`), edited once it is
 * answered, here or in the app. Sent once per question; buttons work only from the owner's linked
 * chat. A restart may send a question that was still open a second time.
 */
export function approvalAlerts(d: {
  db: Db;
  t: TelegramAlerts;
  approvals: BrowseApprovals;
  appOrigin: string;
  log?: (line: string) => void;
}) {
  const { db, t } = d;
  const log = d.log ?? ((line: string) => console.error(line));
  const sent = new Map<string, { chat: string; message: number; open: boolean }>();

  async function linked(hireId: string) {
    const [r] = await db
      .select({ chatId: hires.chatId, tg: alertChannels.telegramChatId })
      .from(hires)
      .leftJoin(alertChannels, eq(alertChannels.userId, hires.userId))
      .where(eq(hires.id, hireId));
    return r ?? null;
  }

  /** Sends new questions, and closes the ones that have been answered or have lapsed. */
  async function show(hireId: string): Promise<void> {
    if (!t.on || !UUID.test(hireId)) return;
    try {
      const asked = await d.approvals.forHire(hireId);
      if (!asked.length) return;
      const r = await linked(hireId);
      if (!r?.tg) return;
      for (const a of asked) {
        const key = `${hireId}:${a.id}`;
        const have = sent.get(key);
        if (a.status === "pending" && !have) {
          const buttons = [
            { text: "Approve", callback_data: `ap:${hireId}:${a.id}:y`, style: "success" },
            { text: "Decline", callback_data: `ap:${hireId}:${a.id}:n`, style: "danger" },
          ];
          const open = d.appOrigin.startsWith("https://")
            ? [{ text: "Open chat", url: `${d.appOrigin}/chat/${r.chatId}` }]
            : [];
          const res = await t.tg("sendMessage", {
            chat_id: r.tg,
            parse_mode: "HTML",
            text: text(a),
            link_preview_options: { is_disabled: true },
            reply_markup: { inline_keyboard: [buttons, ...(open.length ? [open] : [])] },
          });
          if (res.ok)
            sent.set(key, {
              chat: r.tg,
              message: (res.result as { message_id: number }).message_id,
              open: true,
            });
          else log(`telegram: approval ${a.id}: ${res.description}`);
        } else if (a.status !== "pending" && have?.open) {
          have.open = false;
          await t.tg("editMessageText", {
            chat_id: have.chat,
            message_id: have.message,
            parse_mode: "HTML",
            text: closed(a),
            reply_markup: { inline_keyboard: [] },
          });
        }
      }
    } catch (err) {
      log(`telegram: approvals for ${hireId.slice(0, 8)}: ${String(err).slice(0, 120)}`);
    }
  }

  /** A tap on Approve or Decline: signed for the owner and sent to the agent. */
  async function onCallback(cq: CallbackQuery) {
    const [, hireId = "", approvalId = "", choice] = (cq.data ?? "").split(":");
    const answer = (words: string, alert = false) =>
      t
        .tg("answerCallbackQuery", { callback_query_id: cq.id, text: words, show_alert: alert })
        .catch(() => null);
    const r = UUID.test(hireId) ? await linked(hireId) : null;
    if (!r?.tg || r.tg !== String(cq.message?.chat.id))
      return answer("This job isn't linked to this chat any more.", true);
    const approve = choice === "y";
    try {
      const a = await d.approvals.answer(r.chatId, hireId, approvalId, approve);
      await chatStore(db).add(r.chatId, "assistant", answeredNote(a, approve));
      await answer(approve ? "Approved: it goes ahead." : "Declined: nothing is sent.");
    } catch (err) {
      await answer(err instanceof Error ? err.message : "Couldn't send your answer.", true);
    }
    await show(hireId);
  }

  return { show, onCallback };
}

export type ApprovalAlerts = ReturnType<typeof approvalAlerts>;
