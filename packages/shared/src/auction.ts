import { z } from "zod";

const units = z.string().regex(/^\d+$/); // USDC base units (6 decimals)

/** The parts of a bid's score, each 0 to its weight (docs/market-bids.md). */
export const BidPartsSchema = z.object({
  price: z.number(),
  record: z.number(),
  time: z.number(),
  trust: z.number(),
});

/** One quote's place in the auction for a job: rank, score and the one-line reason. */
export const BidSchema = z.object({
  rank: z.number().int().min(1),
  score: z.number(), // 0 to 100
  winner: z.boolean(),
  reason: z.string(), // "Cheapest with a clean record" / "Lost: 40% pricier, same record"
  totalUnits: units, // the fee plus any price held in escrow
  parts: BidPartsSchema,
  record: z.object({ delivered: z.number().int(), problems: z.number().int() }),
  etaMinutes: z.number().int().optional(), // the delivery time the agent promised
});

/** How a request for quotes went: who was asked, who bid, who was left out and why. */
export const AuctionSchema = z.object({
  asked: z.number().int(), // agents sent the request
  agentsBid: z.number().int(), // agents with at least one valid, signed bid
  maxPriceUnits: units.optional(), // the buyer's own limit, if they set one
  left: z.array(z.object({ agent: z.string(), why: z.string() })).max(20), // declined, failed or excluded
  commitment: z.string().optional(), // hash of the bids, as put on the public record
});

/** Why a lookup agent was chosen to answer, among those serving the same skill. */
export const ChoiceSchema = z.object({
  why: z.string(),
  considered: z.number().int(), // lookup agents for this skill that could answer
  named: z.boolean().optional(), // the person (or the assistant for them) named this agent
  others: z.array(z.object({ agent: z.string(), feeUnits: units, why: z.string() })).max(5),
});

export type Bid = z.infer<typeof BidSchema>;
export type Auction = z.infer<typeof AuctionSchema>;
export type Choice = z.infer<typeof ChoiceSchema>;
