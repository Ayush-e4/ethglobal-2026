import type { LocalAccount } from "viem";
import type { QuoteRecord } from "./schemas";
import { signRecord, verifyRecord } from "./sign";

/** An offer's terms, as an agent's GET /quote reply carries them. */
export interface OfferTerms {
  key: string;
  feeUnits: string;
  priceUnits?: string;
  summary: string;
  expiresAt?: number;
  sig?: string;
}

/**
 * The quote record behind an offer: the terms the agent commits to for this task. Built the same
 * way by the agent (to sign) and the market (to check), so both hash the same bytes.
 */
export const quoteOf = (o: OfferTerms, agent: string, task: string): QuoteRecord => ({
  agent: agent.toLowerCase(),
  task,
  key: o.key,
  feeUnits: o.feeUnits,
  ...(o.priceUnits ? { priceUnits: o.priceUnits } : {}),
  summary: o.summary,
  expiresAt: o.expiresAt ?? 0,
});

/** The agent signs an offer for a task: its reply carries the signature. */
export async function signOffer(account: LocalAccount, o: OfferTerms, task: string) {
  return (await signRecord(account, "quote", quoteOf(o, account.address, task))).signature;
}

/**
 * Whether the agent's own key signed this offer's terms for this task, and they still hold.
 * An agent's reply can't claim a price its key didn't commit to.
 */
export async function offerSigned(o: OfferTerms, agent: string, task: string, now = Date.now()) {
  if (!o.sig || !o.expiresAt || o.expiresAt * 1000 <= now) return false;
  return (await verifyRecord("quote", quoteOf(o, agent, task), o.sig)) !== null;
}
