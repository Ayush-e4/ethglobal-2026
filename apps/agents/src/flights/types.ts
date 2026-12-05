import type { FlightLeg } from "@app/travel";
import type { Hex } from "viem";
import type { PaidJob } from "../jobs/types";

/** A flight offered: the Duffel offer it's built on, and the agent's signature on its terms. */
export interface FlightQuote {
  key: Hex; // our id for it (random)
  sig?: Hex; // our key's signature on the offer's terms, for this task (@app/records)
  task: string;
  offerId: string;
  airline: string;
  legs: FlightLeg[];
  total: number; // the fare, paid to the airline (from Duffel's test balance)
  currency: string;
  inr?: number; // the same fare in rupees at today's rate, for showing it
  refundable: boolean;
  changeable: boolean;
  emissionsKg?: number;
  feeUnits: string; // the agent's fee, in USDC units, held in escrow
  priceUnits?: string; // the fare, held in escrow too (testnet scale, from the rupee price)
  expiresAtMs: number;
  tag: string; // "Cheapest", "Fastest", "Most flexible"
}

export type FlightJob = PaidJob;
