import { Erc8004Client } from "@app/erc8004";
import { serve } from "@hono/node-server";
import { privateKeyToAccount } from "viem/accounts";
import { accountEmailOf } from "./account/email";
import { statusText } from "./alerts/commands";
import { liveHires } from "./alerts/live-hires";
import { alertingChats } from "./alerts/routes";
import { startTelegramBot, telegramAlerts } from "./alerts/telegram";
import { telegramChat } from "./alerts/telegram-chat";
import { createApp } from "./app";
import { cardIssuer } from "./cards/issuer";
import { chatStore } from "./chats/store";
import { claudeConcierge } from "./concierge/concierge";
import { saveQuotes } from "./concierge/quote-store";
import type { ToolDeps } from "./concierge/tools";
import { loadConfig } from "./config";
import { connectDb } from "./db/client";
import { loadIdkitConfig } from "./deals/idkit";
import { dealService } from "./deals/service";
import { confirmations } from "./email/confirmations";
import { resendEmail, resendTry } from "./email/resend";
import { loadHiringConfig } from "./hiring/config";
import { disputeRecords } from "./hiring/dispute-record";
import { reportedNote } from "./hiring/disputes";
import { hireFollower } from "./hiring/follow";
import { hiringService } from "./hiring/service";
import { erc8004Market } from "./market/identity";
import { hireRatings } from "./market/ratings";
import { marketplace } from "./market/setup";
import { recordPublisher } from "./records/publisher";
import { marketRecords } from "./records/store";
import { hederaTopic } from "./records/topic";
import { travellerService } from "./travellers/service";
import { hederaWalletChain } from "./wallet/chain";
import { loadWalletConfig } from "./wallet/config";
import { walletApprovals } from "./wallet/ops";
import { walletService } from "./wallet/service";
import { startSpendApproval } from "./world/approval-routes";
import { loadBonusOptions, worldBonus } from "./world/bonus";
import { humanCheckpoint, loadCheckpointOptions } from "./world/checkpoint";
import { worldChecks } from "./world/checks";
import { loadWorldConfig, worldClient } from "./world/oidc";
import { onWorldVerified } from "./world/on-verified";

const config = loadConfig();
const { db } = await connectDb(config.databaseUrl);
const walletCfg = loadWalletConfig();
const walletChain = hederaWalletChain(walletCfg);
const wallets = walletService(db, walletChain, walletCfg);
const approvals = walletApprovals(db, walletChain, config.auth.site);
// World ID: a person who proves they're one gets a welcome bonus, once per World ID, and
// approves larger hires (from WORLD_CHECK_FEE_USDC) in the World ID app.
const worldCfg = loadWorldConfig();
const bonus = worldBonus(db, walletChain, wallets, loadBonusOptions());
// The market's records live in Postgres; the ones anyone should be able to check also go on its
// public topic on Hedera (HCS, MARKET_TOPIC_ID): listings, deliveries, receipts, ratings, disputes
// and our reviews. Best effort: Hedera being slow never holds anyone up.
const pub = recordPublisher(hederaTopic());
// ERC-8004 on Hedera: agents' identities, and each rating as feedback from our concierge (the
// client that hires agents).
const conciergeKey = process.env.CONCIERGE_PRIVATE_KEY as `0x${string}` | undefined;
const erc8004 = erc8004Market({
  registry: new Erc8004Client(),
  reporter: conciergeKey ? privateKeyToAccount(conciergeKey) : null,
});
// Ratings: one per delivered hire, from the account that paid for it.
const ratings = hireRatings(db, { pub, alsoTo: erc8004.feedback });
const checks = worldCfg ? worldChecks(db, worldClient(worldCfg), onWorldVerified({ bonus })) : null;
const { minFeeUnits } = loadCheckpointOptions();
// Passkey accounts pay from their own Face ID wallet; demo accounts from the demo wallet.
// Saved travellers: who each booking is for (private; sent only to the agent hired).
const travellers = travellerService(db);
// Reported problems, on the agent's public record: the market counts them per agent.
const disputes = disputeRecords(db, pub);
// The market, gated by our review of each agent (checked again hourly, and after a report).
const { market, reviews, reads } = marketplace(db, pub, config.appOrigin);
// Agents' signed listings and deliveries, and every payment's receipt. A new or changed listing
// of one of ours (or one someone listed) is reviewed at once.
const records = marketRecords(db, pub, {
  onListed: (agent) => void reviews.onListed(agent).catch(() => {}),
});
const hiring = hiringService(db, loadHiringConfig(), (id) => wallets.get(id, false), {
  guest: travellers.gate(),
  human: checks ? humanCheckpoint(checks, minFeeUnits) : undefined,
  async onDispute(hire, reason, outcome) {
    await disputes.onDispute(hire, reason, outcome);
    void reviews.onDispute(hire.quoteKey).catch(() => {});
  },
  // Every payment's receipt: kept, and on the public topic pointing at its Hedera transaction.
  onPaid: (r) =>
    void records
      .receipt(r)
      .catch((err) => console.error(`receipt ${r.task}: ${String(err).slice(0, 160)}`)),
});
// Phone alerts in Telegram (our own bot; off without TELEGRAM_BOT_TOKEN): each hire is one live
// message there, with Undo and ratings, and the chats' own news buzzes as alerts.
const alerts = telegramAlerts(db, process.env.TELEGRAM_BOT_TOKEN || undefined);
const live = liveHires({
  db,
  t: alerts,
  appOrigin: config.appOrigin,
  cancel: (user, chatId, hireId) => hiring.cancel(user, chatId, hireId),
  async dispute(user, chatId, hireId, reason) {
    const h = await hiring.dispute(user, chatId, hireId, reason);
    await chatStore(db).add(chatId, "assistant", reportedNote(h, reason));
  },
  ratings,
});
// Emails (Resend; off without RESEND_API_KEY): the guest's confirmations, and account notices.
const accountEmail = accountEmailOf(db);
const confirm = confirmations(
  resendEmail(process.env.RESEND_API_KEY, process.env.RESEND_FROM),
  config.appOrigin,
  accountEmail,
);
// Deal drops: one claim per person (World ID through IDKit), paying back a booking's fee.
const deals = dealService(db, {
  idkit: loadIdkitConfig(),
  wallets,
  chain: walletChain,
  chats: chatStore(db),
});
// Shikigami Cards (a mock issuer): agents pay hotels and airlines with one-time cards.
const cards = cardIssuer(db, hiring.registry);
const hiringLive = {
  ...hiring,
  async cancel(...a: Parameters<typeof hiring.cancel>) {
    const h = await hiring.cancel(...a);
    void live.show(h.id);
    return h;
  },
  async cancelBooking(...a: Parameters<typeof hiring.cancelBooking>) {
    const h = await hiring.cancelBooking(...a);
    void confirm.cancelled(h).catch(() => {});
    return h;
  },
};
// The market, quotes and hiring: the concierge's tools, also offered to connected apps (MCP).
const tools: ToolDeps = {
  market,
  saveQuotes: (chatId, shown) => saveQuotes(db, chatId, shown),
  async hire(user, chatId, quoteKey) {
    const h = await hiring.hire(user, chatId, quoteKey);
    void live.show(h.id);
    return h;
  },
  ask: (user, chatId, agent, input) => hiring.ask(user, chatId, agent, input),
};
const concierge = claudeConcierge(tools);
// The concierge in Telegram too: the same turns as the web, in the same chats.
const tgChat = telegramChat({
  db,
  t: alerts,
  concierge,
  appOrigin: config.appOrigin,
  approve: checks
    ? (userId, chatId, quoteKey) =>
        startSpendApproval(db, checks, minFeeUnits, userId, chatId, quoteKey)
    : undefined,
  check: checks ? (id, userId) => checks.get(id, userId) : undefined,
  travellers,
});
startTelegramBot(alerts, (line) => console.error(line), {
  // Book, choices and the offers carousel go to the chat; Undo and ratings to the hire's message.
  onCallback: (cq) =>
    /^([boc]:|tv:|n$)/.test(cq.data ?? "") ? tgChat.onCallback(cq) : live.onCallback(cq),
  status: (chatId) => statusText(db, chatId),
  onText: tgChat.turn,
  onNew: tgChat.fresh,
});
const app = createApp({
  appOrigin: config.appOrigin,
  db,
  auth: config.auth,
  concierge,
  hiring: hiringLive, // undo from the web also updates the Telegram message
  wallets,
  walletChain,
  approvals,
  demoToken: process.env.DEMO_TOKEN || undefined,
  world: { checks, bonus, minFeeUnits },
  travellers,
  alerts,
  tools,
  market: { market, reviews, erc8004, records, reads, ratings, pub },
  cards,
  deals,
  // An app (Claude) was connected: tell the account's own traveller ("me"), if it has one.
  async onAppConnected(userId, app) {
    const me = (await travellers.list(userId)).find((t) => t.isSelf);
    const to = (await accountEmail(userId)) ?? me?.email;
    if (to) await confirm.connected(to, me?.firstName ?? "there", app);
  },
  // A reply made in the app, in the chat Telegram talks to: shown in Telegram too.
  mirrorReply: (userId, chatId, said, reply) => tgChat.mirror(userId, chatId, said, reply),
  // Left before a slow reply was done: a short Telegram nudge (no email: that would be too much).
  async replyReady(userId, chatId, title) {
    const url = `${config.appOrigin}/chat/${chatId}`;
    const sent = await alerts.nudge(userId, `✅ Your answer is ready: ${title}`, {
      label: "Open",
      url,
    });
    console.log(
      `chat ${chatId.slice(0, 8)}: reply ready after its reader left → ${sent ? "Telegram" : "not linked"}`,
    );
  },

  email: {
    available: !!process.env.RESEND_API_KEY,
    tryEmail: resendTry(process.env.RESEND_API_KEY, process.env.RESEND_FROM),
    test: confirm.test,
  },
});
reviews.start(); // our own agents first, then every approved agent hourly
await checks?.resume(); // World ID checks a restart interrupted
// Follows every open hire to the end, from the database: restarts lose nothing.
await hireFollower(
  db,
  hiring.registry,
  alertingChats(db, chatStore(db), alerts, config.appOrigin),
  5000,
  {
    onChange: live.show,
    onBooked: confirm.booked,
    onRebooked: confirm.rebooked,
    async onRefunded(h, why) {
      await cards.voidFor(h.escrowId ?? "");
      await confirm.refunded(h, why);
    },
    async onReleased(h) {
      await cards.capture(h.escrowId ?? ""); // the card's charge is settled from the escrow
      await deals.onReleased(h);
    },
    onDisputeSettled: disputes.onSettled,
  },
).start();
serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`api on http://localhost:${config.port}`),
);
