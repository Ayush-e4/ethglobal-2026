import type { Address, Hex } from "viem";
import type { QuoteBase } from "../jobs/types";

/** A quote the agent signed: this swap, for this recipient, with this floor, for this fee. */
export interface SwapQuote extends QuoteBase {
  sig?: Hex;
  feeUnits: string;
  summary: string;
  tokenOut: string; // symbol
  amountIn: string; // ETH in wei
  poolFee: number; // the Uniswap v3 fee tier it will swap through
  expectedOut: string; // what Uniswap quoted, in the token's smallest unit
  minOut: string; // the floor: the swap reverts (and the fee is refunded) below it
  recipient: Address;
}

/** What is kept per job, so a retry never swaps twice. */
export interface SwapResult {
  hash: Hex;
  status: "sent" | "success" | "reverted";
  amountOut?: string; // what the recipient received, smallest unit
  block?: string;
  sentAt?: number; // unix seconds: when the swap was sent (its deadline runs from here)
}
