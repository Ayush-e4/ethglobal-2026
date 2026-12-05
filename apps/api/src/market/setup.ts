import { marketOf } from "../concierge/market";
import type { Db } from "../db/client";
import type { RecordPublisher } from "../records/publisher";
import { marketReads } from "../records/reads";
import type { SealKeys } from "../seal/keys";
import { type AgentReviewService, agentReviewService } from "./reviews";

/**
 * The market and its gate: agents' signed listings (in Postgres), shown only once our review
 * approves them (set MARKET_REVIEW=off to show every agent, e.g. in a scratch setup). HOUSE_AGENTS
 * lists our own agents' addresses: we answer for those, and review them without an owner.
 */
export function marketplace(
  db: Db,
  pub: RecordPublisher,
  appOrigin: string,
  sealKeys?: SealKeys, // which key a quote request is sealed to (ENS-verified when it can be)
) {
  const gated = process.env.MARKET_REVIEW !== "off";
  let reviews: AgentReviewService | null = null;
  const reads = marketReads(db);
  const market = marketOf(
    reads,
    fetch,
    gated ? async () => (reviews ? reviews.shown() : new Set<string>()) : undefined,
    sealKeys,
  );
  reviews = agentReviewService(db, {
    market,
    pub,
    registryId: process.env.MANDATE_REGISTRY_ID ?? "",
    house: new Set(
      (process.env.HOUSE_AGENTS ?? "")
        .split(",")
        .map((a) => a.trim().toLowerCase())
        .filter(Boolean),
    ),
    allowLocalHttp: ["localhost", "127.0.0.1"].includes(new URL(appOrigin).hostname),
  });
  return { market, reviews, reads };
}
