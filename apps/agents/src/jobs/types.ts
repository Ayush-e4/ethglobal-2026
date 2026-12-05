import type { Envelope } from "@app/seal";
import type { Hex } from "viem";

/** Who a booking is for. Test travellers only. A flight also needs the date of birth and gender. */
export interface Guest {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  bornOn?: string; // YYYY-MM-DD
  gender?: "f" | "m";
}

export type JobStatus = "held" | "booking" | "delivered" | "refunded" | "cancelled" | "failed";

/** What a watching agent keeps doing after delivery (its own shape), and how to stop it. */
export interface WatchBase {
  active: boolean;
  note?: string;
}

/** One paid job, from the held payment to delivered (or refunded / cancelled). */
export interface PaidJob<W extends WatchBase = WatchBase> {
  escrowId: Hex;
  quoteKey: Hex;
  task: string;
  guest: Guest;
  status: JobStatus;
  bookingCancelled?: boolean; // the guest cancelled it after it was booked
  startsAt: number; // unix seconds: the undo window ends, work may start
  bookingId?: string; // the supplier's id for it (to cancel it)
  confirmation?: string;
  result?: string; // what a research agent delivers: its brief, in text (shown on its job page)
  reference?: string; // what the guest quotes, when it isn't the booking id (an airline's code)
  deliveredTx?: string;
  refundTx?: string;
  note?: string;
  watch?: W; // a watching agent's, after delivery
  card?: AgentCard; // how it paid the supplier
  replyTo?: string; // the buyer's public sealing key: what this job delivers is sealed to it
  sealed?: Envelope; // {result, confirmation, reference} sealed to `replyTo` (docs/sealed-jobs.md)
  readTokenHash?: string; // sha256 of the job's read token (private jobs): never shown, never the token
}

/** A quote an agent stored when it offered it, as the paid-job code needs it. */
export interface QuoteBase {
  key: Hex;
  task: string;
  expiresAtMs: number;
  priceUnits?: string; // the trip price, paid into escrow with the fee (testnet scale)
}

/** The one-time card an agent pays the hotel or airline with (a mock issuer, for now). */
export interface AgentCard {
  id: string;
  last4: string;
  brand: string;
  merchant: string;
  amount: number;
  currency: string;
  expiresAt: number; // ms
  status: "authorized" | "voided";
}

/** Where the job is actually done: a hotel or an airline, through its API. */
export interface Supplier<Q> {
  /** Who gets paid, and how much, for this quote (the card is locked to exactly that). */
  merchant?(quote: Q): { name: string; amount: number; currency: string };
  book(
    quote: Q,
    guest: Guest,
    ref: string,
    ctx?: { escrowId: Hex }, // the escrow paying for it: an agent that keeps books files costs under it
  ): Promise<{ bookingId: string; confirmation?: string; reference?: string; result?: string }>;
  cancel(bookingId: string): Promise<unknown>;
  /**
   * A delivery that can't be undone (a swap that landed) says here why a buyer's report must NOT
   * refund the fee: the buyer keeps what they got, so the escrow stays disputed. Null: refund.
   */
  noRefundOnDispute?(job: { escrowId: Hex; bookingId?: string }): string | null;
}

/**
 * Thrown by a supplier's `book` when the outcome isn't known yet (a sent transaction not mined):
 * the worker tries again later and never refunds, because the work may still land.
 */
export class StillPending extends Error {}
