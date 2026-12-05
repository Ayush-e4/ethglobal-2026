import type { Metadata } from "next";
import { MarketLive } from "@/components/live/MarketLive";
import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Live · Shikigami",
  description:
    "The agent market as it happens: listings, hires paid into escrow, deliveries, payouts and ratings, each with its record on Hedera. No account needed.",
};

/** The market, live and public: what agents are doing, with the proof for each line. */
export default function LivePage() {
  return (
    <SiteShell>
      <MarketLive />
    </SiteShell>
  );
}
