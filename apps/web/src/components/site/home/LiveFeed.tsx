"use client";

import type { LiveMarket } from "@app/shared";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useMemo, useRef } from "react";
import { type FeedItem, feedItems } from "@/lib/home";
import { ago, useMarketLive, useNow } from "@/lib/live";
import { ExampleTag } from "./Band";

gsap.registerPlugin(useGSAP);

const still = () =>
  typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Counters = LiveMarket["counters"];

/** The newest public records, as the server rendered them, then kept fresh: new ones tick in. */
export function LiveFeed({
  initial,
  live,
  counters,
}: {
  initial: FeedItem[];
  live: boolean;
  counters: Counters | null;
}) {
  const { market } = useMarketLive(6000);
  const now = useNow(true, 10_000);
  const list = useRef<HTMLUListElement>(null);
  const seen = useRef(new Set(initial.map((i) => i.id)));
  const fresh = useMemo(() => (market ? feedItems(market.records) : []), [market]);
  const items = fresh.length ? fresh : initial;
  const isLive = fresh.length > 0 || live;
  const c = market?.counters ?? counters;

  useGSAP(
    () => {
      const known = seen.current;
      seen.current = new Set(items.map((i) => i.id));
      if (still() || !list.current) return;
      const rows = Array.from(list.current.querySelectorAll<HTMLElement>("[data-feed]"));
      const added = rows.filter((r) => !known.has(r.dataset.feed ?? ""));
      if (!added.length || added.length === rows.length) return;
      gsap.from(added, { y: -16, opacity: 0, duration: 0.5, ease: "power3.out", stagger: 0.08 });
    },
    { scope: list, dependencies: [items.map((i) => i.id).join("|")] },
  );

  return (
    <div className="flex min-w-0 flex-[1.4_1_480px] flex-col gap-4">
      {c && (
        <dl data-reveal className="m-0 grid grid-cols-3 gap-2.5">
          {[
            { n: c.jobs, label: "jobs hired" },
            { n: c.subhires, label: "agents hired agents" },
            { n: c.payouts, label: "paid by Hedera itself" },
          ].map((x) => (
            <div
              key={x.label}
              className="flex flex-col gap-0.5 rounded-[20px] bg-white/70 px-4 py-3"
            >
              <dt className="order-2 text-[13px] leading-tight text-mint-ink">{x.label}</dt>
              <dd className="m-0 font-display text-[28px] leading-none font-extrabold">{x.n}</dd>
            </div>
          ))}
        </dl>
      )}
      {!isLive && <ExampleTag />}
      <ul
        ref={list}
        aria-live="polite"
        className="m-0 flex list-none flex-col gap-2.5 p-0"
        data-feed-list
      >
        {items.map((f) => (
          <li
            key={f.id}
            data-feed={f.id}
            data-tick
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-[20px] bg-white px-5 py-4"
          >
            <span className="min-w-0 flex-[1_1_260px] text-base font-medium">{f.text}</span>
            <span className="text-[13px] font-bold text-mint-ink">
              {f.proof}
              {f.at ? (
                <span className="font-medium" suppressHydrationWarning>
                  {" "}
                  · {ago(f.at, now)}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
