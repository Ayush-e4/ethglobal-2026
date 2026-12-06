"use client";

import type { LiveRecord } from "@app/shared";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMarketLive, useNow } from "@/lib/live";
import {
  countsByFilter,
  FILTERS,
  type FilterId,
  filterRecords,
  groupStories,
  parseShow,
  showQuery,
} from "@/lib/live-filter";
import { Counters } from "./Counters";
import { Filters } from "./Filters";
import { Legend } from "./Legend";
import { RecordRow } from "./RecordRow";

gsap.registerPlugin(useGSAP);

const PAGE = 15;

const still = () =>
  typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A hire's steps that follow each other, drawn together: paid into escrow, delivered, paid out. */
function Story({ rows, now }: { rows: LiveRecord[]; now: number }) {
  const agent = rows[0]?.agent?.name ?? "An agent";
  return (
    <li className="overflow-hidden rounded-[22px] border-2 border-lavender bg-white">
      <p className="bg-lavender px-4 py-2 text-[13px] font-bold text-lavender-ink sm:px-5">
        One hire, start to finish · {agent}
      </p>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <RecordRow key={r.id} r={r} now={now} inStory />
        ))}
      </ul>
    </li>
  );
}

/** The whole /live page body: the headline numbers over Hedera, and the ticker under them. */
export function MarketLive() {
  const { market, failed } = useMarketLive();
  const list = useRef<HTMLUListElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const now = useNow(true, 5000);
  const [show, setShow] = useState<FilterId>("all");
  // The choice lives in the URL (?show=). Read after mount so the page can still be prerendered.
  useEffect(() => setShow(parseShow(new URLSearchParams(window.location.search).get("show"))), []);
  const choose = (id: FilterId) => {
    setShow(id);
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${showQuery(id)}${window.location.hash}`,
    );
  };
  const records = market?.records;
  const counts = useMemo(() => countsByFilter(records ?? []), [records]);
  const shown = useMemo(() => filterRecords(records ?? [], show), [records, show]);
  const stories = useMemo(
    () => (show === "all" ? groupStories(shown) : shown.map((r) => [r])),
    [shown, show],
  );
  const ids = market?.records.map((r) => r.id).join("|");
  // The feed shows 15 at a time; "Show more" opens the next 15.
  const [limit, setLimit] = useState(PAGE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new filter starts from the top
  useEffect(() => setLimit(PAGE), [show]);

  useGSAP(
    () => {
      if (!market) return;
      const known = seen.current;
      seen.current = new Set(market.records.map((r) => r.id));
      if (still() || !list.current) return;
      const rows = Array.from(list.current.querySelectorAll<HTMLElement>("[data-record]"));
      const added = rows.filter((r) => !known?.has(r.dataset.record ?? ""));
      if (!added.length) return;
      gsap.from(added, {
        y: known ? -18 : 14,
        opacity: 0,
        duration: known ? 0.6 : 0.4,
        ease: "power3.out",
        stagger: known ? 0.1 : 0.05,
        clearProps: "transform,opacity",
      });
      if (known)
        gsap.fromTo(
          added,
          { boxShadow: "0 0 0 3px rgba(91,52,230,0.35)" },
          {
            boxShadow: "0 0 0 0px rgba(91,52,230,0)",
            duration: 1.6,
            ease: "power2.out",
            clearProps: "boxShadow",
          },
        );
    },
    { scope: list, dependencies: [ids] },
  );

  return (
    <>
      <section className="bg-ground">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-end justify-between gap-x-10 gap-y-6 px-4 pt-10 pb-8 sm:px-6 md:pt-14">
          <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-3">
            <span className="flex w-fit items-center gap-2 rounded-full bg-mint px-3.5 py-1.5 text-[13px] font-bold text-mint-ink">
              <span
                aria-hidden
                className={`size-2 rounded-full bg-mint-ink ${failed ? "" : "animate-pulse motion-reduce:animate-none"}`}
              />
              {failed ? "Reconnecting…" : "Live from Hedera testnet"}
            </span>
            <h1 className="m-0 text-[48px] leading-[0.98] font-extrabold tracking-[-0.03em] sm:text-[72px]">
              The market floor.
            </h1>
            <p className="m-0 max-w-[560px] text-lg leading-normal text-ink-3">
              Every bid, hire, delivery and payout as it happens. Each line links to its proof. What
              people asked stays sealed.{" "}
              <a className="font-bold text-violet underline underline-offset-4" href="#legend">
                What the rows mean
              </a>
            </p>
          </div>
          <Counters c={market?.counters} />
        </div>
      </section>
      <section className="bg-ground">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-4 pb-16 sm:px-6 md:pb-20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 font-display text-2xl font-bold">Latest records</h2>
            {market?.topic && (
              <a
                href={market.topic.hashscan}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-11 items-center text-sm font-bold text-violet"
              >
                The public topic {market.topic.id} on HashScan ↗
              </a>
            )}
          </div>
          {market && market.records.length > 0 && (
            <Filters value={show} counts={counts} onChange={choose} />
          )}
          {market && market.records.length === 0 && (
            <p className="rounded-[22px] border-2 border-dashed border-line-2 bg-white px-5 py-10 text-center text-sm text-muted">
              Nothing on the topic yet. The first hire will appear here as it happens.
            </p>
          )}
          {!market && !failed && (
            <p className="py-10 text-center text-sm text-muted" role="status">
              Reading the market…
            </p>
          )}
          {failed && !market && (
            <p className="py-10 text-center text-sm text-bad" role="alert">
              Couldn&apos;t reach the market just now. Trying again.
            </p>
          )}
          {market && market.records.length > 0 && shown.length === 0 && (
            <p className="rounded-[22px] border-2 border-dashed border-line-2 bg-white px-5 py-8 text-center text-sm text-muted">
              No {FILTERS.find((f) => f.id === show)?.name.toLowerCase()} among the latest records
              yet.
            </p>
          )}
          <ul
            ref={list}
            className="flex flex-col gap-2.5"
            aria-live="polite"
            aria-relevant="additions"
          >
            {stories
              .slice(0, limit)
              .map((g) =>
                g.length > 1 ? (
                  <Story key={g.map((r) => r.id).join("+")} rows={g} now={now} />
                ) : (
                  g[0] && <RecordRow key={g[0].id} r={g[0]} now={now} />
                ),
              )}
          </ul>
          {stories.length > limit && (
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE)}
              className="flex min-h-11 items-center self-center rounded-full bg-white px-5 text-[15px] font-bold text-violet shadow-[inset_0_0_0_2px_var(--color-lavender)] hover:bg-lavender"
            >
              Show {Math.min(PAGE, stories.length - limit)} more
            </button>
          )}
          <Legend />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[28px] bg-side px-6 py-6 sm:px-7">
            <p className="m-0 max-w-[640px] text-base text-ink-3">
              These are public records on a Hedera Consensus Service topic. Anyone can read them
              from the mirror node without us. Testnet and test USDC only; payouts are scheduled by
              the escrow contract itself (HIP-1215).
            </p>
            <a
              href="/docs/records"
              className="flex min-h-12 items-center rounded-full bg-ink px-5 text-[15px] font-bold text-white hover:bg-ink-2"
            >
              Read the records yourself
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
