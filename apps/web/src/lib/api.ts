import type { Card } from "@app/shared";
import type { RunRef } from "./brain";
import { ApiError, noAnswer, SIGNED_OUT_EVENT, saying } from "./errors";

/** Shapes the API returns (apps/api). USDC amounts in base units travel as strings. */
export interface Me {
  id: string;
  isDemo: boolean; // "Try the demo": spends from the shared demo wallet, with daily caps
  displayName: string | null;
  roles: ("user" | "admin")[];
}

export interface ChatSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  cards: Card[];
  createdAt: string;
  proactive?: boolean; // the assistant wrote first: a reminder, a follow-up, a finished task
  runs?: RunRef[]; // background tasks started in this reply
}

/** A hire as GET /chats/:id/hires shows it: the hire card's live status. */
export interface HireView {
  id: string;
  title: string;
  agentName: string;
  feeUnits: string;
  priceUnits: string | null; // the price of the thing bought, in the same escrow (testnet scale: 1 unit = ₹1)
  card: {
    last4: string;
    brand: string;
    merchant: string;
    amount: number;
    currency: string;
    status: "authorized" | "captured" | "voided";
    expiresAt: string;
  } | null; // the one-time card the agent paid the supplier with (simulated)
  status:
    | "paying"
    | "held"
    | "cancelled"
    | "delivered"
    | "released"
    | "refunded"
    | "failed"
    | "disputed";
  payTx: string | null; // the Hedera transaction that holds the fee
  undoUntil: string | null;
  bookingRef: string | null;
  note: string | null;
  watching: boolean; // a watching agent still at work after it's paid
  watchNote: string | null; // e.g. "Saved ₹800 · 1 rebook · watching the price until 20 Dec"
  canSimulateDrop?: boolean; // demo only
  reviewUntil: string | null; // after delivery: a problem can be reported until then
  canReport: boolean;
  bookingCancelledAt: string | null; // the guest cancelled it afterwards
  canCancelBooking: boolean;
  guestName: string | null;
  chatId: string;
  createdAt: string;
}

/** A browsing agent's question before it submits or sends, from GET /chats/:id/approvals. */
export interface ApprovalView {
  id: string;
  hireId: string;
  agentName: string;
  what: string; // the agent's words: shown as text, never trusted
  site: string | null; // the page's host
  url: string | null;
  status: "pending" | "approved" | "declined" | "expired";
  askedAt: string;
  expiresAt: string | null; // no answer by then counts as no
  hasShot: boolean; // GET /chats/:id/hires/:hireId/approvals/:id/shot
}

/** GET /trips: a job, with the chat it was made in. */
export type Trip = HireView & { chatTitle: string };

/** GET /receipts/:id: a job's public proof. */
export interface Receipt {
  title: string;
  agentName: string;
  feeUnits: string;
  status: HireView["status"];
  bookedAt: string;
  guest: string; // initials
  bookingRef: string | null; // only in part
  bookingCancelled: boolean;
  priceUnits: string | null;
  card: Pick<
    NonNullable<HireView["card"]>,
    "last4" | "merchant" | "amount" | "currency" | "status"
  > | null;
  note: string | null;
  escrow: {
    state: string;
    amountUnits: string;
    deliveredAt: string | null;
    reviewSeconds: number;
  } | null;
  links: { label: string; url: string }[];
}

/** The marketplace's review of an agent: shown only when approved. */
export interface AgentReviewView {
  status: "approved" | "failed" | "suspended";
  operator: "agentnet" | "person";
  checks: { id: string; ok: boolean; note: string }[];
  note: string | null;
  checkedAt: string;
  record: string | null; // this review on the market's public topic (HashScan)
}

/** GET /market/agents: an agent from its signed listing, its record and our review of it. */
export interface MarketAgentView {
  address: string;
  name: string;
  skill: string;
  title: string | null;
  description: string;
  feeUnits: string;
  service: { model: string; promise: string; afterwards?: string } | null;
  delivered: number; // jobs delivered, or for a lookup agent, paid answers delivered
  disputes: number;
  rating: { average: number; count: number } | null;
  kind: "booking" | "lookup";
  guestFields: ("bornOn" | "gender")[]; // what it gets of a traveller, besides name, email, phone
  review: AgentReviewView | null;
  // Its ENS name, only when it could be checked now (no badge when ENS can't be reached).
  ens: { name: string; status: "verified" | "mismatch" } | null;
}

/** GET /market/agents/:address: one agent's page. */
export type AgentPageView = MarketAgentView & {
  form: {
    properties: Record<string, { type: string; description?: string }>;
    required: string[];
  } | null;
  endpointHost: string;
  hederaAccount: string | null;
  erc8004: {
    agentId: string;
    url: string;
    reputation: { count: number; average: number } | null; // paying buyers' ratings
    reporter: string | null; // who gave that feedback: our concierge
  } | null;
  links: { label: string; url: string }[];
  /** Its sealing key: jobs are sealed to it (post-quantum). `verified`: its ENS name commits to it. */
  seal: { fingerprint: string; status: "verified" | "unverified" | "mismatch" } | null;
  /** What its ENS name says and the checks behind the badge (null: it has no name). */
  ensDetail: {
    name: string | null;
    status: "verified" | "mismatch" | "unreachable" | null;
    reason: string | null;
    agentId: string | null;
    checks: { id: string; ok: boolean | null; required: boolean; note: string }[];
    records: {
      text: Record<string, string>;
      paidIn: { chainId: number; token: string | null }[] | null;
      hasAccounts: boolean;
    } | null;
  } | null;
};

/** GET /wallet: a passkey account's Face ID wallet. Demo accounts have none. */
export interface WalletInfo {
  demo: boolean;
  wallet: null | {
    address: string; // EVM address
    hederaId: string | null; // 0.0.x
    status: "creating" | "ready" | "failed";
    usdcUnits: string | null;
    giftUnits: string | null; // the test USDC it started with, if any
  };
}

/** A saved traveller: who a booking can be for (private to the account). */
export interface Traveller {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  bornOn: string | null; // flights need it
  gender: "f" | "m" | null; // as on the ID: flights need it
  isSelf: boolean;
}

/** GET /wallet/limits: what the concierge may spend from your wallet, and where. */
export interface WalletLimit {
  id: string;
  chatId: string;
  chatTitle: string;
  agentName: string | null;
  mandateId: string;
  budgetUnits: string;
  remainingUnits: string | null;
  expiresAt: string;
  status: "active" | "expired" | "cancelled";
}

export * from "./brain";
export { ApiError } from "./errors";

/** A blip worth a quiet second try: no answer, or the API restarting behind the proxy. */
const passing = (status: number) =>
  status === 0 || status === 502 || status === 503 || status === 504;

/**
 * Same-origin call to the API (Next forwards /api/* to it, so the cookie stays first-party).
 * Fails with an ApiError whose message a person can read. Reads (GET) try twice more on a blip
 * before giving up; anything that changes something is never sent twice.
 */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = init.method ?? "GET";
  for (const wait of method === "GET" ? [600, 1500, -1] : [-1]) {
    try {
      return await once<T>(path, method, init.body);
    } catch (err) {
      const blip = err instanceof ApiError && passing(err.status) && navigator.onLine !== false;
      if (wait < 0 || !blip) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw noAnswer(); // not reached
}

async function once<T>(path: string, method: string, body: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  }).catch(() => {
    throw noAnswer();
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) {
    if (res.status === 401 && data.error === "signed_out")
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw new ApiError(res.status, saying(res.status, data), data.error);
  }
  return data as T;
}

/** A one-time agent card, in a line: "•••• 4821 · Park Inn · ₹12,347 · charged". */
export const cardLine = (c: NonNullable<HireView["card"]>) =>
  `•••• ${c.last4} · ${c.merchant} · ${c.currency === "INR" ? `₹${Math.round(c.amount).toLocaleString("en-IN")}` : `${c.currency} ${c.amount}`} · ${
    { authorized: "on hold", captured: "charged", voided: "released" }[c.status]
  }`;
/** Escrowed price units (testnet scale, 1 unit = ₹1) → "₹12,347". */
export const rupeesOf = (units: string) => `₹${Number(units).toLocaleString("en-IN")}`;

/** 20000 → "0.02". */
/** "0.05"; a lookup's tiny fee keeps its digits: "0.001". */
export const usdc = (units: string | bigint) => {
  const n = Number(units) / 1e6;
  // Up to four decimals, at least two: 0.02, 0.025, 0.0137, 0.0015, 0.10.
  return n > 0 && n < 0.01 ? String(Number(n.toFixed(4))) : n.toFixed(4).replace(/0{1,2}$/, "");
};
/** "★ 4.0 · 3 paid hires": an agent's ratings, one per delivered hire, by the buyer who paid. */
export const paidRating = (r: { average: number; count: number }) =>
  `★ ${r.average.toFixed(1)} · ${r.count} paid ${r.count === 1 ? "hire" : "hires"}`;
export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/** HashScan opens a transaction by its Hedera id (0.0.x@seconds.nanos). */
export const hashscanTx = (tx: string) => `https://hashscan.io/testnet/transaction/${tx}`;
export const hashscanAccount = (id: string) => `https://hashscan.io/testnet/account/${id}`;
