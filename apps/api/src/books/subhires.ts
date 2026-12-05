import { escrowStory } from "../live/scout-escrow";
import type { BooksLine } from "./reader";

/** One agent this agent paid, and where that money is: told from its own signed lines. */
export interface SubHire {
  escrow: string;
  at: number;
  amountUnits: string;
  description: string;
  counterparty: { account?: string; address?: string; name?: string } | null;
  /** held → delivered → released, or → disputed → refunded, or reclaimed. */
  steps: string[];
  /** Where it stands: "now" (still open), "done" (paid out) or "bad" (disputed, refunded). */
  tone: "now" | "done" | "bad";
  /** Each step with a transaction, on HashScan. */
  proofs: { label: string; url: string }[];
}

/**
 * The agent's sub-hires that went through escrow, newest first, with the live view's own grouping
 * of each one's steps (`escrowStory`), so the page never parses line ids itself. A direct payment
 * (no escrow) has no steps and isn't listed here: it's in the ledger.
 */
export function subHires(lines: BooksLine[], hashscanUrl: string): SubHire[] {
  const net = {
    network: hashscanUrl.includes("mainnet") ? ("mainnet" as const) : ("testnet" as const),
  };
  const about = lines.filter((l) => l.record.escrow);
  const out: SubHire[] = [];
  for (const l of lines) {
    const r = l.record;
    if (r.kind !== "cost" || r.category !== "agent" || !r.escrow) continue;
    const story = escrowStory(l, about, net);
    if (!story) continue;
    out.push({
      escrow: r.escrow,
      at: r.at,
      amountUnits: r.amountUnits,
      description: r.description,
      counterparty: r.counterparty ?? null,
      steps: story.steps,
      tone: story.state === "bad" ? "bad" : story.state === "done" ? "done" : "now",
      proofs: story.proofs
        .filter((p) => p.kind === "tx")
        .map((p) => ({ label: p.label, url: p.url })),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}
