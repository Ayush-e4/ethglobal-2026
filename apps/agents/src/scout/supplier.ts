import { randomBytes } from "node:crypto";
import { signOffer } from "@app/records";
import { type Offer, parseUsdc } from "@app/shared";
import { type Hex, keccak256, type LocalAccount, toHex } from "viem";
import type { QuoteBase, Supplier } from "../jobs/types";
import type { JsonStore } from "../store";
import { pricingOf } from "./pricing";
import type { Researcher } from "./research";

const QUOTE_SECONDS = 600;

/** What Scout offered: a brief on one topic, at its fee. */
export interface ScoutQuote extends QuoteBase {
  sig?: Hex;
  topic: string;
  feeUnits: string;
  /** What it expected the brief to cost when it priced it (pricing.ts): goes on the books. */
  expectedCostUnits?: string;
}

/** A price for a topic: the fee, and the costs it was worked out from. */
export type PriceFor = (topic: string) => Promise<{ feeUnits: bigint; expectedCostUnits: bigint }>;

/** A quote for a brief, free; its terms signed with Scout's key, firm for 10 minutes. */
export async function scoutQuote(
  d: {
    agent: LocalAccount;
    quotes: JsonStore<ScoutQuote>;
    feeUsd: string;
    /** Cost-plus. Without it, or if it fails, the fee is the listed fee. */
    price?: PriceFor;
    /** The least it charges: the paid route asks the buyer for this, plus the quote's price on top. */
    floorUsd?: string;
  },
  q: { task: string; topic: string },
): Promise<ScoutQuote> {
  const listed = parseUsdc(d.feeUsd.replace("$", ""));
  const priced = await d.price?.(q.topic).catch(() => null);
  const fee = priced?.feeUnits ?? listed;
  const floor = d.floorUsd ? parseUsdc(d.floorUsd.replace("$", "")) : listed;
  const stored: ScoutQuote = {
    key: `0x${randomBytes(32).toString("hex")}` as Hex,
    task: q.task,
    topic: q.topic,
    feeUnits: fee.toString(),
    // The paid route charges the floor and this on top, which together are the fee on the quote.
    priceUnits: (fee > floor ? fee - floor : BigInt(0)).toString(),
    ...(priced ? { expectedCostUnits: priced.expectedCostUnits.toString() } : {}),
    expiresAtMs: Date.now() + QUOTE_SECONDS * 1000,
  };
  const signed = { ...stored, sig: await signOffer(d.agent, toScoutOffer(stored), q.task) };
  d.quotes.set(signed.key, signed);
  return signed;
}

export function toScoutOffer(q: ScoutQuote): Offer {
  return {
    key: q.key,
    sig: q.sig,
    expiresAt: Math.floor(q.expiresAtMs / 1000),
    title: "Research brief",
    subtitle: q.topic.slice(0, 160),
    summary: `Research brief: ${q.topic}`.slice(0, 300),
    feeUnits: q.feeUnits,
    refundable: true,
    details: [
      "About 170 words, with its sources named",
      "Buys live data from other agents on the market",
      "Scout's revenue and costs are public on Hedera",
    ],
  };
}

/**
 * The job itself: Scout researches the topic (hiring and paying other agents, paying for its own
 * inference) and the brief is the delivery. The escrow's result hash commits to the brief's hash;
 * the text is on the job's page (`result`).
 */
export const scoutSupplier = (researcher: Researcher): Supplier<ScoutQuote> => ({
  book: async (q, _guest, _ref, ctx) => {
    if (!ctx) throw new Error("no escrow to file the books under");
    // What it charged and expected to spend goes on the books before the work starts.
    if (q.expectedCostUnits)
      await researcher.recordPricing(ctx.escrowId, pricingOf(q)).catch(() => {}); // the books are not a reason to fail the job
    const brief = await researcher.brief(q.topic, ctx.escrowId);
    if (!brief) throw new Error("the model wrote nothing");
    return {
      bookingId: `brief:${keccak256(toHex(brief))}`,
      reference: `brief-${ctx.escrowId.slice(2, 10)}`,
      result: brief.slice(0, 1500),
    };
  },
  cancel: async () => {}, // nothing to cancel: a brief is text
});
