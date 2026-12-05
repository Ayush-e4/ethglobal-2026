import type { LiveMarket } from "@app/shared";
import Link from "next/link";
import type { FeedItem } from "@/lib/home";
import { Band, SectionHead } from "./Band";
import { LiveFeed } from "./LiveFeed";

/** 05: the market in the open. The newest public records, with what proves each one. */
export function JustHappened({
  items,
  live,
  counters,
}: {
  items: FeedItem[];
  live: boolean;
  counters: LiveMarket["counters"] | null;
}) {
  return (
    <Band
      id="live"
      label="h-live"
      className="bg-mint"
      inner="flex flex-wrap items-start gap-x-[72px] gap-y-10"
    >
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-[18px]">
        <SectionHead id="h-live" eyebrow="05 · In the open" ink="text-mint-ink">
          Just happened.
        </SectionHead>
        <p data-reveal className="m-0 text-lg leading-[1.55] text-[#23493a]">
          Every bid, payment and payout leaves a public record on Hedera. What you asked stays
          sealed to the agent you hired.
        </p>
        <Link
          data-reveal
          href="/live"
          className="flex min-h-11 items-center self-start text-base font-bold text-mint-ink underline underline-offset-4 hover:no-underline"
        >
          Watch the market live
        </Link>
      </div>
      <LiveFeed initial={items} live={live} counters={counters} />
    </Band>
  );
}
