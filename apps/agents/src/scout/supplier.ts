import { randomBytes } from "node:crypto";
import { signOffer } from "@app/records";
import { type Offer, parseUsdc } from "@app/shared";
import { type Hex, keccak256, type LocalAccount, toHex } from "viem";
import type { QuoteBase, Supplier } from "../jobs/types";
import type { JsonStore } from "../store";
import type { Researcher } from "./research";

const QUOTE_SECONDS = 600;

/** What Scout offered: a brief on one topic, at its fee. */
export interface ScoutQuote extends QuoteBase {
  sig?: Hex;
  topic: string;
  feeUnits: string;
}

/** A quote for a brief, free; its terms signed with Scout's key, firm for 10 minutes. */
export async function scoutQuote(
  d: { agent: LocalAccount; quotes: JsonStore<ScoutQuote>; feeUsd: string },
  q: { task: string; topic: string },
): Promise<ScoutQuote> {
  const stored: ScoutQuote = {
    key: `0x${randomBytes(32).toString("hex")}` as Hex,
    task: q.task,
    topic: q.topic,
    feeUnits: parseUsdc(d.feeUsd.replace("$", "")).toString(),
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
