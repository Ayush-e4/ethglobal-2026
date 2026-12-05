import type { Card } from "@app/shared";
import { and, desc, eq } from "drizzle-orm";
import { type TurnRunner, turnRunner } from "../brain/turns/runner";
import type { Concierge } from "../brain/types";
import { chatStore } from "../chats/store";
import type { Db } from "../db/client";
import { alertChannels, chats, messages, users } from "../db/schema";
import type { TravellerService } from "../travellers/service";
import type { CallbackQuery } from "./live-hires";
import type { TelegramAlerts, TgPhotos } from "./telegram";
import { showSlide } from "./telegram-carousel";
import { ACTION_CARDS, deliverReply } from "./telegram-deliver";
import { carouselRef, esc, quoteButton } from "./telegram-format";
import { telegramLinks } from "./telegram-links";
import { telegramTravellers } from "./telegram-travellers";
import { draftTurn, inOrder } from "./telegram-turn";

export interface TelegramChatDeps {
  db: Db;
  t: TelegramAlerts;
  concierge: Concierge;
  turns?: TurnRunner; // the app's turn runner, so web and Telegram share each chat's queue
  appOrigin: string;
  travellers?: TravellerService; // who jobs are for
  log?: (line: string) => void;
}

/**
 * The concierge in Telegram. A linked Telegram chat talks to one Shikigami chat (the same turns,
 * tools and payments as the web, saved in that chat; /new starts another). The reply streams in
 * as a draft ("Thinking…", then the text as it's written) and is then sent for good; offers come
 * as photos with Hire buttons; "who is it for" is asked here. Spending limits need Face ID, so
 * those point to the web. A message sent while a reply is running waits its turn in the chat's
 * queue (the same queue as the web's), then is answered.
 */
export function telegramChat(d: TelegramChatDeps) {
  const { db, t } = d;
  const store = chatStore(db);
  const log = d.log ?? ((line: string) => console.error(line));
  const turns = d.turns ?? turnRunner({ db, concierge: d.concierge, log });
  const say = (chatId: string, text: string, extra: Record<string, unknown> = {}) =>
    t.tg("sendMessage", { chat_id: chatId, text, ...extra }).catch(() => null);
  const people = telegramTravellers(t, d.travellers, say);

  const { link, chatFor } = telegramLinks(db, store);

  const serial = inOrder();

  /** Up to the queue: who it is, a guest's details caught, the chat, the message saved. */
  async function begin(tgChatId: string, text: string, photos?: TgPhotos) {
    const l = await link(tgChatId);
    const [user] = l ? await db.select().from(users).where(eq(users.id, l.userId)) : [];
    if (!l || !user) {
      await say(tgChatId, "Connect this chat first: Shikigami → Settings → Phone alerts.");
      return null;
    }
    // "Someone else": this message is the guest's details, so it never reaches the concierge.
    const guest = photos
      ? { handled: false as const }
      : await people.intercept(tgChatId, user.id, l.appChatId, text);
    if (guest.handled) return guest.carryOn ? { carryOn: guest.carryOn, job: null } : null;
    const chat = await chatFor(user.id, l.appChatId, text || "A photo");
    const thumbs: Card[] = photos ? [{ type: "photos", thumbs: photos.thumbs }] : [];
    const { turn: job } = await turns.submit({
      user,
      chatId: chat.id,
      text,
      images: photos?.images,
      save: () => store.add(chat.id, "user", text, thumbs),
    });
    return { user, chat, job, carryOn: null };
  }

  /** One turn with the concierge, as if typed in the app's chat. */
  async function turn(tgChatId: string, text: string, photos?: TgPhotos): Promise<void> {
    try {
      const started = await serial(tgChatId, () => begin(tgChatId, text, photos));
      if (!started) return;
      if (started.carryOn !== null) return await turn(tgChatId, started.carryOn);
      const { user, chat, job } = started;
      if (job.state === "queued")
        await say(tgChatId, "Got it: I'll answer that right after the reply I'm on.");
      const out = await draftTurn(t, tgChatId, job);
      if (out.state === "error" || !out.reply) {
        await say(tgChatId, "Sorry, something went wrong. Please try again.");
        return;
      }
      await deliverReply(t, say, tgChatId, out.reply, `${d.appOrigin}/chat/${chat.id}`, (card) =>
        card.type === "traveller" ? people.ask(tgChatId, user.id, card) : Promise.resolve(),
      );
    } catch (err) {
      log(`telegram chat ${tgChatId}: ${String(err).slice(0, 160)}`);
      await say(tgChatId, "Sorry, something went wrong. Please try again.");
    }
  }

  /** The latest cards in the Telegram chat's Shikigami chat (what its buttons stand for). */
  async function recentCards(tgChatId: string): Promise<Card[]> {
    const l = await link(tgChatId);
    if (!l?.appChatId) return [];
    const rows = await db
      .select({ cards: messages.cards })
      .from(messages)
      .innerJoin(chats, eq(chats.id, messages.chatId))
      .where(
        and(
          eq(messages.chatId, l.appChatId),
          eq(chats.userId, l.userId),
          eq(messages.role, "assistant"),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(10);
    return rows.flatMap((r) => r.cards);
  }

  /** The reply a Hire or choice button stands for. */
  async function buttonReply(tgChatId: string, data: string): Promise<string | null> {
    for (const c of await recentCards(tgChatId)) {
      if (c.type === "quotes") {
        const q = c.quotes.find((x) => quoteButton(x.key) === data);
        if (q) return q.reply;
      }
      if (c.type === "options" && data.startsWith("o:"))
        return c.options[Number(data.slice(2))]?.reply ?? null;
    }
    return null;
  }

  /** ◀ ▶ or 📷 on the offers carousel: the same message shows another hotel or photo. */
  async function turnCarousel(cq: CallbackQuery) {
    const ref = (cq.data ?? "").split(":")[1];
    const card = (await recentCards(String(cq.message?.chat.id ?? ""))).find(
      (c): c is Extract<Card, { type: "quotes" }> => c.type === "quotes" && carouselRef(c) === ref,
    );
    return card ? showSlide(t, card, cq) : false;
  }

  return {
    turn,

    /**
     * A reply made in the app, in the Shikigami chat this Telegram chat talks to (after a Face ID
     * approval, say): shown here too, so the conversation carries on in both places. Not a reply
     * that asks for something in the app: the person is there doing it. True if it was sent.
     */
    async mirror(
      userId: string,
      chatId: string,
      said: string,
      reply: { text: string; cards: Card[] },
    ) {
      if (reply.cards.some((c) => ACTION_CARDS.has(c.type))) return false;
      const [l] = await db
        .select({ tg: alertChannels.telegramChatId })
        .from(alertChannels)
        .where(and(eq(alertChannels.userId, userId), eq(alertChannels.appChatId, chatId)));
      if (!l?.tg) return false;
      const tg = l.tg;
      await say(tg, `<i>In the app:</i> ${esc(said.slice(0, 300))}`, { parse_mode: "HTML" });
      await deliverReply(t, say, tg, reply, `${d.appOrigin}/chat/${chatId}`);
      return true;
    },

    /** "/new": the next message starts a new Shikigami chat. */
    async fresh(tgChatId: string) {
      people.forget(tgChatId);
      await db
        .update(alertChannels)
        .set({ appChatId: null })
        .where(eq(alertChannels.telegramChatId, tgChatId));
      await say(tgChatId, "New conversation: tell me what you need.");
    },

    /** A button under a reply: the carousel's ◀ ▶ 📷, or Hire, or a choice. */
    async onCallback(cq: CallbackQuery) {
      const tgChatId = String(cq.message?.chat.id ?? "");
      if (cq.data?.startsWith("tv:")) {
        const l = await link(tgChatId);
        const card = (await recentCards(tgChatId)).find(
          (c): c is Extract<Card, { type: "traveller" }> => c.type === "traveller",
        );
        const carryOn = await people.pick(cq, tgChatId, l, card);
        if (carryOn) await turn(tgChatId, carryOn);
        return;
      }
      if (cq.data === "n" || cq.data?.startsWith("c:")) {
        const turned = cq.data !== "n" && (await turnCarousel(cq).catch(() => false));
        await t
          .tg("answerCallbackQuery", {
            callback_query_id: cq.id,
            ...(cq.data !== "n" && !turned
              ? { text: "Those offers have expired: ask again." }
              : {}),
          })
          .catch(() => null);
        return;
      }
      const reply = tgChatId ? await buttonReply(tgChatId, cq.data ?? "") : null;
      await t
        .tg("answerCallbackQuery", {
          callback_query_id: cq.id,
          text: reply ? "On it…" : "That choice has expired: ask again.",
        })
        .catch(() => null);
      if (reply) await turn(tgChatId, reply);
    },
  };
}

export type TelegramChat = ReturnType<typeof telegramChat>;
