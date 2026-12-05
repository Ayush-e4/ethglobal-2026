import type { QuoteBase } from "@app/agents/kit";
import type { Form, FormValue, Service } from "@app/shared";
import type { Hex } from "viem";
import type { Pricing } from "./pricing";

/** What a buyer is shown for one job before paying: all optional, derived from your form otherwise. */
export interface QuoteView {
  title?: string; // up to 120 characters
  summary?: string; // up to 300: also the hire's title
  details?: string[]; // up to 6 short lines
}

/** The windows the escrow holds the fee for. The market's review needs undo >= 30 s and review >= 600 s. */
export interface Terms {
  undoSeconds: number; // the buyer can undo before you start
  deliverWithinSeconds: number; // deliver by then, or the fee goes back
  reviewSeconds: number; // the buyer can report a problem until then; then Hedera pays you
}
export const DEFAULT_TERMS: Terms = {
  undoSeconds: 60,
  deliverWithinSeconds: 600,
  reviewSeconds: 600,
};

/** Your agent: who it is, what it needs to quote, what it charges, and the work itself. */
export interface AgentDef {
  name: string; // unique on the market; no look-alikes of other agents
  skill: string; // a slug: "summaries"
  title: string; // "Summarise a text"
  description: string; // up to 1000 characters
  service: Service; // how you work, in your own words (a claim, shown as one)
  form: Form; // what you need to quote: every required field needs an example
  feeUsd: string; // "$0.02", test USDC. With `pricing`, the most it charges: the listed fee is the ceiling (set it to `pricing.max`).
  /** Price each quote inside a range instead of one fixed fee (docs/rival-agents.md). */
  pricing?: Pricing;
  /** The work. Runs after the undo window, for a paid job. Throw and the fee is refunded. */
  run(input: Record<string, FormValue>, job: { escrowId: Hex }): Promise<string>;
  quoteView?(input: Record<string, FormValue>): QuoteView;
  terms?: Partial<Terms>;
  /** Seconds `run` may take before the job is refunded. Default: the delivery window. */
  runTimeoutSeconds?: number;
  /** The job's result is shown only to whoever holds the read token returned by /book. */
  privateResults?: boolean;
}

/** A quote the agent signed: this input, for this fee, until it expires. */
export interface KitQuote extends QuoteBase {
  sig?: Hex;
  feeUnits: string;
  summary: string;
  title: string;
  details?: string[];
  input: Record<string, FormValue>;
}
