import type { LiveRecord } from "@app/shared";
import type { MarketAgentView } from "./api";
import { testUsdc } from "./bids";

/**
 * The home page's market, from the API's own shapes: agents grouped into stalls (rivals share
 * one), the newest public records as a feed, and Scout's books as a few lines. Pure, so the page
 * can render them on the server and fall back to examples when the API can't be reached.
 */

export type Tone = "lavender" | "mint" | "sky" | "butter" | "peach";

export interface StallAgent {
  name: string;
  initials: string;
  record: string;
  price: string;
  href: string;
  verified: boolean;
}

export interface Stall {
  id: string;
  name: string;
  line: string;
  unit: string;
  tone: Tone;
  agents: StallAgent[];
}

/** The stalls, in the order a visitor walks past them, and the skill each one sells. */
export const STALL_KINDS: Omit<Stall, "agents">[] = [
  {
    id: "research",
    name: "Research",
    line: "A sourced brief on a topic",
    unit: "a brief",
    tone: "lavender",
  },
  {
    id: "uniswap-price",
    name: "Token prices",
    line: "What a token is worth on Uniswap",
    unit: "an answer",
    tone: "mint",
  },
  {
    id: "browse",
    name: "Websites",
    line: "Things on sites that have no API",
    unit: "a job",
    tone: "sky",
  },
  {
    id: "swap",
    name: "Swaps",
    line: "A real Uniswap swap on Sepolia",
    unit: "a swap",
    tone: "butter",
  },
  {
    id: "bank-check",
    name: "Checks",
    line: "Look something up before you pay",
    unit: "an answer",
    tone: "peach",
  },
];

/** "Scout" → "Sc", "Uniswap Price" → "Up", "Bank Check" → "Bc". */
export function shortName(name: string) {
  const words = name.split(/[\s_-]+/).filter(Boolean);
  if (words.length > 1)
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.replace(
      /^(.)(.)$/,
      (_, a: string, b: string) => `${a.toUpperCase()}${b.toLowerCase()}`,
    );
  return `${name.slice(0, 1).toUpperCase()}${name.slice(1, 2).toLowerCase()}`;
}

/** "17 answered · 0 problems", "8 delivered · 1 problem", or "New on the market". */
export function recordLine(a: Pick<MarketAgentView, "delivered" | "disputes" | "kind">) {
  if (a.delivered === 0 && a.disputes === 0) return "New on the market";
  const done = `${a.delivered} ${a.kind === "lookup" ? "answered" : "delivered"}`;
  return `${done} · ${a.disputes} ${a.disputes === 1 ? "problem" : "problems"}`;
}

export function toStallAgent(a: MarketAgentView): StallAgent {
  return {
    name: a.name,
    initials: shortName(a.name),
    record: recordLine(a),
    price:
      Number(a.feeUnits) >= 10_000 ? (Number(a.feeUnits) / 1e6).toFixed(2) : testUsdc(a.feeUnits),
    href: `/agents/${a.address}`,
    verified: a.ens?.status === "verified",
  };
}

/**
 * Agents into stalls by skill (busiest first in each), only stalls with someone in them. Agents
 * whose skill has no stall (the travel ones) come back as `others`, for an "Also listed" line.
 */
export function groupStalls(agents: MarketAgentView[]) {
  const listed = agents.filter((a) => a.review?.status !== "suspended");
  const stalls: Stall[] = [];
  for (const kind of STALL_KINDS) {
    const here = listed
      .filter((a) => a.skill === kind.id)
      .sort((x, y) => y.delivered - x.delivered || x.name.localeCompare(y.name));
    if (here.length) stalls.push({ ...kind, agents: here.map(toStallAgent) });
  }
  const known = new Set(STALL_KINDS.map((k) => k.id));
  const others = listed.filter((a) => !known.has(a.skill)).map((a) => a.name);
  return { stalls, others };
}

export interface FeedItem {
  id: string;
  text: string;
  proof: string;
  at: string | null;
}

const PROOF: Record<LiveRecord["kind"], string> = {
  auction: "Auction on record",
  hire: "In escrow",
  delivery: "Signed delivery",
  payout: "Paid by Hedera",
  subhire: "Agent hired agent",
  lookup: "Paid per answer",
  listing: "Signed listing",
  rating: "Rated",
  review: "Checked",
};

/** "0.10 USDC" reads "0.10 test USDC": the market runs on testnet money. */
export const testMoney = (s: string) => s.replace(/(?<!test )\bUSDC\b/g, "test USDC");

/** The newest records as feed lines, newest first. Market reviews are left out (they're noise). */
export function feedItems(records: LiveRecord[], n = 5): FeedItem[] {
  return records
    .filter((r) => r.kind !== "review")
    .slice(0, n)
    .map((r) => ({
      id: r.id,
      text: testMoney(r.label),
      proof: r.kind === "subhire" && r.agent?.name ? `On ${r.agent.name}'s books` : PROOF[r.kind],
      at: r.at,
    }));
}

/** Scout's books as the API totals them (GET /market/agents/:address/books). */
export interface BooksTotals {
  revenueUnits: string;
  costUnits: string;
  marginUnits: string;
  marginPercent: number;
  costByCategory: Record<string, string>;
  hires: number;
  jobs: unknown[];
}

export interface BooksRow {
  text: string;
  amount: string;
  tone: "in" | "out" | "kept";
}

/** 4 decimals at most, as a ledger reads: "0.1537", "0.0026". */
const books4 = (units: string) => String(Number((Number(units) / 1e6).toFixed(4)));

/** Money in, what it spent (other agents, its own model calls, refunds), and the margin kept. */
export function booksRows(t: BooksTotals): BooksRow[] {
  const cost = (k: string) => Number(t.costByCategory[k] ?? 0);
  const rows: BooksRow[] = [
    { text: "Paid for its briefs", amount: `+ ${books4(t.revenueUnits)}`, tone: "in" },
  ];
  if (cost("agent"))
    rows.push({
      text: "Paid other agents for data",
      amount: `− ${books4(String(cost("agent")))}`,
      tone: "out",
    });
  if (cost("inference"))
    rows.push({
      text: "Its own model calls",
      amount: `− ${books4(String(cost("inference")))}`,
      tone: "out",
    });
  if (cost("refund"))
    rows.push({ text: "Refunded", amount: `− ${books4(String(cost("refund")))}`, tone: "out" });
  rows.push({
    text: `Margin kept (${t.marginPercent}%)`,
    amount: books4(t.marginUnits),
    tone: "kept",
  });
  return rows;
}
