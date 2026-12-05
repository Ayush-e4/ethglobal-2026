/**
 * The live view's event shapes, shared by the API (which builds them) and the web app (which
 * draws them). One chat's story is a list of these in time order; the market's public ticker
 * uses `LiveRecord`. Amounts are USDC base units (6 decimals) as strings, like everywhere else.
 */

/** Who did it: the person, the assistant, a market agent, Hedera itself, or the market's record. */
export interface LiveActor {
  kind: "user" | "assistant" | "agent" | "hedera" | "market";
  name: string;
  /** An agent's EVM address (lowercase), when it is one. */
  address?: string;
  /** Its ERC-8004 identity, when we've confirmed one. */
  erc8004Id?: string;
}

/** A link anyone can open to check the event: HashScan, the mirror node, an ERC-8004 identity. */
export interface LiveProof {
  kind: "tx" | "topic" | "mirror" | "erc8004" | "schedule" | "contract";
  label: string;
  url: string;
}

export type LiveKind =
  | "asked" // the person said something
  | "tool" // the assistant used a tool (searched, read memory, ...)
  | "quote" // an agent's signed quote
  | "hire" // the person chose an agent
  | "escrow" // USDC held in escrow on Hedera
  | "undo_window" // the time to change your mind
  | "undone" // the person undid it
  | "delivered" // the agent's signed delivery
  | "review_window" // the time to report a problem
  | "payout_scheduled" // Hedera scheduled the payout itself (HIP-1215)
  | "payout_paid" // Hedera paid the agent
  | "refund" // the money went back
  | "dispute" // a problem was reported
  | "rating" // the person rated the agent
  | "lookup" // a paid question to a lookup agent
  | "subhire" // an agent hired another agent
  | "approval" // an agent asked for the person's OK before an irreversible step
  | "run"; // a background task moved on

/** done: happened. now: happening (a window open). next: still to come. bad: went wrong. */
export type LiveState = "done" | "now" | "next" | "bad";

export interface LiveEvent {
  /** Stable: the same thing always has the same id, so a changed event replaces its old self. */
  id: string;
  /** ISO time it happened (or began). */
  at: string;
  kind: LiveKind;
  state: LiveState;
  actor: LiveActor;
  /** Who the money or the job went to, when there is one. */
  counterparty?: LiveActor;
  /** One plain-English line. */
  label: string;
  detail?: string;
  /** USDC base units. */
  amountUnits?: string;
  /** Money in (a refund) or out (held, paid): the sign to draw. */
  direction?: "in" | "out";
  /** A window: when it ends, so the app can count down. */
  endsAt?: string;
  /** An event this one belongs under: a sub-hire sits beneath the hire that caused it. */
  parent?: string;
  proofs: LiveProof[];
}

/** One line of the market's public ticker: a record on Hedera. */
export interface LiveRecord {
  id: string;
  at: string;
  kind:
    | "listing"
    | "hire"
    | "delivery"
    | "payout"
    | "rating"
    | "lookup"
    | "subhire"
    | "review"
    | "auction";
  label: string;
  detail?: string;
  amountUnits?: string;
  agent?: { name: string; address?: string };
  proofs: LiveProof[];
}

/** GET /live: the headline numbers and the newest public records. */
export interface LiveMarket {
  counters: {
    agents: number;
    jobs: number;
    usdcUnits: string;
    /** USDC held in escrow right now: hires paid in and not yet released or refunded. */
    escrowUnits: string;
    /** Agents hiring agents (sub-hires), from receipts and agents' signed books. */
    subhires: number;
    /** Payouts Hedera made by itself (HIP-1215). */
    payouts: number;
    records: number;
  };
  topic: { id: string; hashscan: string; mirror: string } | null;
  records: LiveRecord[];
  now: string;
}
