import type { ListingRecord, MarketClient } from "@app/records";

/**
 * Puts the agent on the market, signed with its own key: sent at every start (the market keeps
 * an unchanged listing as it is, and puts a changed one on its public log on Hedera). The API
 * may start after the agents, so this keeps trying in the background and never holds the agent
 * up. Resolves to whether the market took it.
 */
export async function keepListed(
  market: MarketClient,
  listing: Omit<ListingRecord, "agent" | "issuedAt">,
  log: (line: string) => void = (l) => console.log(l),
): Promise<boolean> {
  try {
    const r = await market.listing(listing);
    log(
      `${listing.name}: ${r.status === "unchanged" ? "listing unchanged" : "listed"} on the market`,
    );
    return true;
  } catch (err) {
    log(`${listing.name}: not listed: ${String(err).slice(0, 160)}`);
    return false;
  }
}
