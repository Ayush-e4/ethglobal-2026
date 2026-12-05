import { Hono } from "hono";
import { cors } from "hono/cors";
import { deviceRoutes } from "./account/devices";
import { emailRoutes } from "./account/email";
import { alertRoutes } from "./alerts/routes";
import type { TelegramAlerts } from "./alerts/telegram";
import { deviceLinks } from "./auth/device-links";
import { type AuthConfig, authRoutes } from "./auth/routes";
import { type BooksConfig, booksRoutes } from "./books/routes";
import type { LoopStore } from "./brain/loops/store";
import type { McpStore } from "./brain/mcp/store";
import type { McpDeps } from "./brain/mcp/types";
import type { MemoryStore } from "./brain/memory/store";
import { brainRoutes } from "./brain/routes";
import type { RunBus } from "./brain/routes/runs";
import type { RunService } from "./brain/runs/service";
import type { StandingStore } from "./brain/standing/store";
import { turnRoutes } from "./brain/turns/routes";
import { type TurnRunner, turnRunner } from "./brain/turns/runner";
import type { Concierge, Luna } from "./brain/types";
import type { CardIssuerService } from "./cards/issuer";
import { chatRoutes, type MirrorReply, type ReplyReady } from "./chats/routes";
import type { Market } from "./concierge/market";
import type { ToolDeps } from "./concierge/tools";
import type { Db } from "./db/client";
import { dealRoutes } from "./deals/routes";
import type { DealService } from "./deals/service";
import type { Email, TryEmail } from "./email/resend";
import type { EnsService } from "./ens/service";
import { approvalRoutes } from "./hiring/approval-routes";
import { limitRoutes } from "./hiring/limit-routes";
import { hireRoutes } from "./hiring/routes";
import type { HiringService } from "./hiring/service";
import { inPersonRoutes } from "./inperson/routes";
import { approvalEvents } from "./live/approvals";
import { marketLiveRoutes } from "./live/public-routes";
import { liveRoutes } from "./live/routes";
import { booksSubHires, scoutSubHires } from "./live/scout-books";
import { earningsRoutes } from "./market/earnings-routes";
import type { Erc8004Market } from "./market/identity";
import { jobRoutes } from "./market/job-routes";
import { ratingRoutes } from "./market/rating-routes";
import type { HireRatings } from "./market/ratings";
import type { AgentReviewService } from "./market/reviews";
import { marketRoutes } from "./market/routes";
import { statsRoutes } from "./market/stats";
import { grantRoutes } from "./mcp/grants";
import { oauthRoutes } from "./mcp/oauth";
import { mcpRoutes } from "./mcp/routes";
import type { RecordPublisher } from "./records/publisher";
import type { MarketReads } from "./records/reads";
import { recordRoutes } from "./records/routes";
import type { MarketRecords } from "./records/store";
import { travellerRoutes } from "./travellers/routes";
import type { TravellerService } from "./travellers/service";
import { tripRoutes } from "./trips/routes";
import type { WalletChain } from "./wallet/chain";
import { walletLimitRoutes } from "./wallet/limits-routes";
import type { WalletApprovals } from "./wallet/ops";
import { walletRoutes } from "./wallet/routes";
import type { WalletService } from "./wallet/service";
import { watchdogRoutes } from "./watchdog/routes";
import type { Watchdog } from "./watchdog/watchdog";

export type AppOptions = {
  appOrigin: string;
  db: Db;
  auth: AuthConfig;
  concierge: Concierge;
  turns?: TurnRunner; // every chat reply runs through it (shared with Telegram); default: its own
  brain?: {
    memories: MemoryStore;
    loops: LoopStore;
    runs: RunService;
    bus?: RunBus;
    pollMs?: number;
    deps?: { luna: Pick<Luna, "containerFile"> }; // files the code interpreter made
    mcp?: { store: McpStore; deps: McpDeps }; // the person's own MCP servers (Settings)
    standing?: { store: StandingStore }; // standing orders
  }; // memories, settings, loops, runs, code files, MCP servers, standing orders
  hiring?: HiringService;
  wallets?: WalletService;
  walletChain?: WalletChain; // with `approvals`: Face ID approvals of spending limits
  approvals?: WalletApprovals;
  demoToken?: string; // enables the "simulate a price drop" demo control
  alerts?: TelegramAlerts; // phone alerts in Telegram
  watchdog?: Watchdog | null; // gas balances for /status/balances
  travellers?: TravellerService; // saved travellers: who bookings are for
  tools?: ToolDeps; // the concierge's tools, also offered to connected apps over MCP
  // Agent pages and listing; agents' signed records; ratings; the market's public topic (HCS).
  market?: {
    market: Market;
    reviews: AgentReviewService;
    erc8004?: Erc8004Market;
    records?: MarketRecords;
    reads?: MarketReads;
    ens?: EnsService;
    ratings?: HireRatings;
    pub?: RecordPublisher;
  };
  books?: BooksConfig; // agents' public books (Scout), read from their HCS topic
  onAppConnected?: (userId: string, app: string) => Promise<unknown>; // the security email
  deals?: DealService; // deal drops: one claim per Face ID account (not offered in the app now)
  email?: { available: boolean; tryEmail: TryEmail; test: (to: string) => Email }; // account email
  replyReady?: ReplyReady; // a slow reply finished after its reader left: nudge them
  cards?: CardIssuerService; // the (mock) issuer of agents' one-time cards
  replyReadyAfterMs?: number; // how long a reply must take to be worth it (tests: 0)
  mirrorReply?: MirrorReply; // a reply made in the app, shown in the chat's Telegram chat too
};

export function createApp(o: AppOptions) {
  const { appOrigin, db, auth, concierge, hiring, wallets } = o;
  const app = new Hono();
  app.use("*", cors({ origin: appOrigin, credentials: true }));
  app.get("/health", (c) => c.json({ ok: true }));
  if (o.watchdog !== undefined) app.route("/", watchdogRoutes(o.watchdog));
  const onSignUp = wallets ? (id: string) => void wallets.ensure(id).catch(() => {}) : undefined;
  const links = deviceLinks(); // "use this account on another device" codes
  app.route("/", authRoutes(db, auth, onSignUp, links));
  // Chat replies run as turns: one at a time per chat, queued, resumable, stoppable.
  const turns = o.turns ?? turnRunner({ db, concierge });
  const { replyReady, replyReadyAfterMs: readyAfterMs, mirrorReply: mirror } = o;
  app.route("/", chatRoutes(db, turns, { replyReady, readyAfterMs, mirror }));
  app.route("/", turnRoutes(db, turns));
  if (o.brain) app.route("/", brainRoutes(db, o.brain));
  if (hiring) app.route("/", hireRoutes(db, hiring, o.demoToken));
  if (hiring?.approvals) app.route("/", approvalRoutes(db, hiring.approvals));
  if (hiring) app.route("/", tripRoutes(db, hiring, o.market?.pub));
  if (o.market) app.route("/", marketRoutes(db, o.market));
  if (hiring) app.route("/", jobRoutes(hiring));
  if (o.books) app.route("/", booksRoutes(o.books));
  const { records, ratings, pub } = o.market ?? {};
  if (records && pub) app.route("/", recordRoutes(records, pub));
  if (ratings && pub) app.route("/", ratingRoutes(db, ratings, pub));
  app.route("/", statsRoutes(db)); // public counts for the landing page
  // The live view: one event stream per chat (the owner's), and the market's public ticker.
  const net = pub ? { network: pub.topic.network, topicId: pub.topic.topicId } : undefined;
  if (o.market) app.route("/", earningsRoutes(db, { net, registry: hiring?.registryAddress }));
  app.route(
    "/",
    liveRoutes(db, {
      net,
      registry: hiring?.registryAddress,
      extra: [
        ...(hiring?.approvals ? [approvalEvents(hiring.approvals)] : []),
        ...(o.books ? [scoutSubHires(o.books.reader)] : []), // sub-hires, from the agent's own books
      ],
    }),
  );
  app.route(
    "/",
    marketLiveRoutes(db, net, {
      registry: hiring?.registryAddress,
      extra: o.books ? [booksSubHires(o.books.reader)] : [],
    }),
  );
  if (o.deals) app.route("/", dealRoutes(db, o.deals));
  if (o.cards) app.route("/", o.cards.routes);
  if (o.email) app.route("/", emailRoutes(db, o.email));
  // Connected apps (Claude): OAuth to connect, and the concierge's tools over MCP.
  app.route("/", oauthRoutes(db, appOrigin, o.onAppConnected));
  app.route("/", grantRoutes(db));
  if (hiring && o.tools)
    app.route(
      "/",
      mcpRoutes(db, appOrigin, {
        tools: o.tools,
        hiring,
        books: o.books,
        net,
        registry: hiring.registryAddress,
      }),
    );
  if (o.alerts) app.route("/", alertRoutes(db, o.alerts));
  if (o.travellers) app.route("/", travellerRoutes(db, o.travellers));
  if (wallets) app.route("/", walletRoutes(db, wallets));
  if (wallets && o.approvals)
    app.route("/", deviceRoutes(db, { wallets, approvals: o.approvals, links }));
  if (hiring && wallets) app.route("/", inPersonRoutes(db, hiring, wallets));
  if (hiring && wallets && o.walletChain && o.approvals) {
    app.route("/", limitRoutes(db, hiring, wallets, o.walletChain, o.approvals));
    const registry = hiring.registry;
    app.route("/", walletLimitRoutes(db, { wallets, approvals: o.approvals, registry }));
  }
  return app;
}
