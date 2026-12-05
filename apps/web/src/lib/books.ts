/** An agent's public books, as the API serves them (GET /market/agents/:address/books). */
export interface BooksLine {
  id: string;
  kind: "revenue" | "cost" | "decision" | "credit";
  category: string;
  job: string | null;
  escrow: string | null;
  at: number;
  amountUnits: string;
  description: string;
  counterparty: { account?: string; name?: string } | null;
  payment: { tx: string; hashscan: string } | null;
  hcs: { seq: number; hashscan: string };
}
export interface SubHire {
  escrow: string;
  at: number;
  amountUnits: string;
  description: string;
  counterparty: { account?: string; address?: string; name?: string } | null;
  steps: string[];
  tone: "now" | "done" | "bad";
  proofs: { label: string; url: string }[];
}
/** How an agent buys, from its own signed decision lines (absent from an older API). */
export interface BuyingView {
  decisions: {
    id: string;
    at: number;
    skill: string;
    description: string;
    asked: { name: string; priceUnits: string; eligible: boolean; note: string | null }[];
    chosen: { name: string; priceUnits: string } | null;
    savedUnits: string;
    hashscan: string;
  }[];
  decisionCount: number;
  savedUnits: string;
  pricedJobs: {
    job: string | null;
    at: number;
    feeUnits: string;
    expectedCostUnits: string;
    expectedMarginUnits: string;
    actual: { revenueUnits: string; costUnits: string; marginUnits: string } | null;
  }[];
}

/**
 * The margin per job, in USDC units: the real one (its fee booked, its costs paid) for the jobs
 * that have one, else what it priced in. Null before it has priced a job.
 */
export function marginPerJob(b: BuyingView): { units: number; real: boolean } | null {
  const real = b.pricedJobs.filter((j) => j.actual);
  const rows = real.length ? real : b.pricedJobs;
  if (rows.length === 0) return null;
  const sum = rows.reduce((n, j) => n + Number(j.actual?.marginUnits ?? j.expectedMarginUnits), 0);
  return { units: sum / rows.length, real: real.length > 0 };
}

export interface BooksView {
  topic: { id: string; hashscan: string };
  totals: {
    revenueUnits: string;
    costUnits: string;
    marginUnits: string;
    marginPercent: number | null;
    hires: number;
    outsideRevenueUnits: string;
    costByCategory: { agent: string; inference: string; refund: string };
  };
  revenueByPayer: {
    account: string | null;
    address: string | null;
    units: string;
    hires: number;
    builder: boolean;
  }[];
  subHires?: SubHire[]; // absent from an older API
  buying?: BuyingView; // absent from an older API
  reconciliation: { lines: number; decisions: number; rejectedMessages: number; ok: boolean };
  lines: BooksLine[];
}

/** USDC base units → "0.0200" (four decimals: lookups cost fractions of a cent). */
export const usd = (units: string | number) => {
  const n = Number(units) / 1e6;
  return `${n < 0 ? "−" : ""}${Math.abs(n).toFixed(4)}`;
};
export const when = (s: number) =>
  new Date(s * 1000).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
export const link = "text-teal underline underline-offset-2";

export interface Point {
  at: number;
  revenue: number;
  cost: number;
}

/**
 * Running revenue and cost over time, in USDC units, from the money lines (decisions move no
 * money; a credit takes away from costs). Oldest first, one point per line.
 */
export function cumulative(lines: BooksLine[]): Point[] {
  const money = lines.filter((l) => l.kind !== "decision").sort((a, b) => a.at - b.at);
  let revenue = 0;
  let cost = 0;
  return money.map((l) => {
    const n = Number(l.amountUnits);
    if (l.kind === "revenue") revenue += n;
    else cost += l.kind === "credit" ? -n : n;
    return { at: l.at, revenue, cost };
  });
}
