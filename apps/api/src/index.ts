import { ensVerifier, sepoliaClient, viemEnsReads } from "@app/ens";
import { Erc8004Client } from "@app/erc8004";
import { serve } from "@hono/node-server";
import { privateKeyToAccount } from "viem/accounts";
import { accountEmailOf } from "./account/email";
import { approvalAlerts } from "./alerts/approval-alerts";
import { statusText } from "./alerts/commands";
import { liveHires } from "./alerts/live-hires";
import { alertingChats } from "./alerts/routes";
import { startTelegramBot, telegramAlerts } from "./alerts/telegram";
import { telegramChat } from "./alerts/telegram-chat";
import { createApp } from "./app";
import { booksFromEnv } from "./books/setup";
import { createBrain } from "./brain";
import { pgRunBus } from "./brain/bus";
import { openAiLuna } from "./brain/luna";
import { pgBossQueue } from "./brain/pgboss";
import { offQueue } from "./brain/queue";
import { turnRunner } from "./brain/turns/runner";
import { cardIssuer } from "./cards/issuer";
import { chatStore } from "./chats/store";
import { saveQuotes } from "./concierge/quote-store";
import type { ToolDeps } from "./concierge/tools";
import { loadConfig } from "./config";
import { connectDb } from "./db/client";
import { dealService } from "./deals/service";
import { confirmations } from "./email/confirmations";
import { resendEmail, resendTry } from "./email/resend";
import { ensService } from "./ens/service";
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
import { buyerKeys, resultOpener } from "./seal/buyer";
import { listingSealKey, type SealKeys } from "./seal/keys";
import { travellerService } from "./travellers/service";
import { hederaWalletChain } from "./wallet/chain";
import { loadWalletConfig } from "./wallet/config";
import { walletApprovals } from "./wallet/ops";
import { walletService } from "./wallet/service";
import { watchdogFromEnv } from "./watchdog/setup";

const config = loadConfig();
const { db, sql: pgSql } = await connectDb(config.databaseUrl);
const walletCfg = loadWalletConfig();
const walletChain = hederaWalletChain(walletCfg);
const wallets = walletService(db, walletChain, walletCfg);
const approvals = walletApprovals(db, walletChain, config.auth.site);
// The market's records live in Postgres; the ones anyone should be able to check also go on its
// public topic on Hedera (HCS, MARKET_TOPIC_ID): listings, deliveries, receipts, ratings, disputes
// and our reviews. Best effort: Hedera being slow never holds anyone up.
const pub = recordPublisher(hederaTopic());
// ERC-8004 on Hedera: agents' identities, and each rating as feedback from our concierge (the
// client that hires agents).
const conciergeKey = process.env.CONCIERGE_PRIVATE_KEY as `0x${string}` | undefined;
const erc8004Registry = new Erc8004Client();
const erc8004 = erc8004Market({
  registry: erc8004Registry,
  reporter: conciergeKey ? privateKeyToAccount(conciergeKey) : null,
});
// Ratings: one per delivered hire, from the account that paid for it.
const ratings = hireRatings(db, { pub, alsoTo: erc8004.feedback });
// Passkey accounts pay from their own Face ID wallet; demo accounts from the demo wallet.
// Saved travellers: who each booking is for (private; sent only to the agent hired).
const travellers = travellerService(db);
// Reported problems, on the agent's public record: the market counts them per agent.
const disputes = disputeRecords(db, pub);
// The market, gated by our review of each agent (checked again hourly, and after a report).
// A job is sealed to the agent's key (docs/sealed-jobs.md): ENS-verified when ENS can confirm it.
const sealKeys: SealKeys = (a) => (ens ? ens.sealing(a) : listingSealKey(a));
const { market, reviews, reads } = marketplace(db, pub, config.appOrigin, sealKeys);
// ENS names for agents (Sepolia, via SEPOLIA_RPC_URL): an agent claims a name in its signed
// listing and it's believed only if it resolves to the agent's key and its ERC-8004 entry. If
// ENS can't be reached the market works as before, without badges. ENS_DISABLED=1 turns it off;
// ENS_ENFORCE=off shows badges but never refuses a hire; ENS_STRICT=1 also refuses names that
// couldn't be checked.
const ensReads = viemEnsReads(sepoliaClient());
const ens =
  process.env.ENS_DISABLED === "1"
    ? undefined
    : ensService({
        verifier: ensVerifier({ ens: ensReads, registry: erc8004Registry }),
        reads: ensReads,
        market,
        enforce: process.env.ENS_ENFORCE !== "off",
        strict: process.env.ENS_STRICT === "1",
      });
// Agents' signed listings and deliveries, and every payment's receipt. A new or changed listing
// of one of ours (or one someone listed) is reviewed at once.
const records = marketRecords(db, pub, {
  onListed: (agent) => void reviews.onListed(agent).catch(() => {}),
  escrowOf: (id) => hiring.registry.getEscrow(id), // a lookup agent's delivery is checked on Hedera
});
const hiring = hiringService(db, loadHiringConfig(), (id) => wallets.get(id, false), {
  guest: travellers.gate(),
  verifyAgent: ens ? (address) => ens.refusal(address) : undefined,
  async sealKey(address) {
    const a = (await market.all()).find((x) => x.agent.toLowerCase() === address.toLowerCase());
    return a ? sealKeys(a) : { status: "none" };
  },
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
// A browsing agent's question before it submits or sends: Approve / Decline on the phone too.
const approvalsTg = approvalAlerts({
  db,
  t: alerts,
  approvals: hiring.approvals,
  appOrigin: config.appOrigin,
});
// Emails (Resend; off without RESEND_API_KEY): the guest's confirmations, and account notices.
const accountEmail = accountEmailOf(db);
const confirm = confirmations(
  resendEmail(process.env.RESEND_API_KEY, process.env.RESEND_FROM),
  config.appOrigin,
  accountEmail,
);
// Deal drops: one claim per Face ID account, paying back a booking's fee (not offered in the
// app now; claims made earlier are still paid back).
const deals = dealService(db, {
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
  ens,
  saveQuotes: (chatId, shown) => saveQuotes(db, chatId, shown),
  async hire(user, chatId, quoteKey) {
    const h = await hiring.hire(user, chatId, quoteKey);
    void live.show(h.id);
    return h;
  },
  ask: (user, chatId, agent, input) => hiring.ask(user, chatId, agent, input),
};
// The brain: a general assistant on the OpenAI Responses API (one model, gpt-6-luna), with
// memory, follow-ups and background tasks. Its jobs run in pg-boss, inside this process.
// If the queue can't start, chat still works: background jobs are skipped (and logged).
const queue = await pgBossQueue(process.env.DATABASE_URL ?? "", (line) =>
  console.error(line),
).catch((err) => {
  console.error(`pg-boss didn't start, background jobs are off: ${String(err).slice(0, 300)}`);
  return offQueue;
});
const brain = createBrain({
  db,
  luna: openAiLuna(),
  queue,
  market: tools,
  // A follow-up or a finished task also goes to Telegram, if the person linked it.
  notify: (userId, chatId, text) =>
    alerts.nudge(userId, text.slice(0, 3500), {
      label: "Open",
      url: `${config.appOrigin}/chat/${chatId}`,
    }),
});
await brain.startWorkers();
const concierge = brain.assistant;
// Chat replies run as turns (docs/chat-protocol.md); Telegram shares them, and each chat's queue.
const turns = turnRunner({ db, concierge });
const tgChat = telegramChat({
  db,
  t: alerts,
  concierge,
  turns,
  appOrigin: config.appOrigin,
  travellers,
});
startTelegramBot(alerts, (line) => console.error(line), {
  // Book, choices and the offers carousel go to the chat; Undo and ratings to the hire's message.
  onCallback: (cq) =>
    /^([boc]:|tv:|n$)/.test(cq.data ?? "")
      ? tgChat.onCallback(cq)
      : cq.data?.startsWith("ap:")
        ? approvalsTg.onCallback(cq)
        : live.onCallback(cq),
  status: (chatId) => statusText(db, chatId),
  onText: tgChat.turn,
  onNew: tgChat.fresh,
});
// Gas watchdog: balances of every gas-paying account, and (WATCHDOG=on) top-ups from the operator.
const gas = watchdogFromEnv();
const app = createApp({
  watchdog: gas?.dog ?? null,
  appOrigin: config.appOrigin,
  db,
  auth: config.auth,
  concierge,
  turns,
  brain: { ...brain, bus: pgRunBus(pgSql) },
  hiring: hiringLive, // undo from the web also updates the Telegram message
  wallets,
  walletChain,
  approvals,
  demoToken: process.env.DEMO_TOKEN || undefined,
  travellers,
  alerts,
  tools,
  market: { market, reviews, erc8004, records, reads, ratings, pub, ens },
  books: booksFromEnv() ?? undefined,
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
gas?.start();
reviews.start(); // our own agents first, then every approved agent hourly
// Follows every open hire to the end, from the database: restarts lose nothing.
await hireFollower(
  db,
  hiring.registry,
  alertingChats(db, chatStore(db), alerts, config.appOrigin),
  5000,
  {
    onChange: (id) => Promise.all([live.show(id), approvalsTg.show(id)]),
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
    // What a sealed job delivered: opened with the hire's own key (seal/buyer.ts).
    ...(conciergeKey ? { openSealed: resultOpener(db, buyerKeys(conciergeKey)) } : {}),
  },
).start();
serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`api on http://localhost:${config.port}`),
);
