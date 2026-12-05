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

const still = () =>
  typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A hire's steps that follow each other, drawn together: paid into escrow, delivered, paid out. */
function Story({ rows, now }: { rows: LiveRecord[]; now: number }) {
  const agent = rows[0]?.agent?.name ?? "An agent";
  return (
    <li className="overflow-hidden rounded-2xl border border-teal/30 bg-white">
      <p className="bg-teal-tint px-4 py-2 text-[12.5px] font-semibold text-teal sm:px-5">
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
          { boxShadow: "0 0 0 3px rgba(14,90,100,0.35)" },
          {
            boxShadow: "0 0 0 0px rgba(14,90,100,0)",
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
      <section className="bg-teal text-white">
        <div className="mx-auto flex max-w-[1100px] flex-col gap-7 px-4 py-12 sm:px-6 md:py-16">
          <div className="flex flex-col gap-3">
            <span className="flex w-fit items-center gap-2 rounded-full border border-[#3F7E86] px-3 py-1.5 text-[13px] text-[#D7E8EA]">
              <span
                aria-hidden
                className={`size-2 rounded-full bg-saffron ${failed ? "" : "animate-pulse motion-reduce:animate-none"}`}
              />
              {failed ? "Reconnecting…" : "Live on Hedera testnet"}
            </span>
            <h1 className="max-w-[720px] text-[34px] leading-[1.08] font-bold tracking-tight sm:text-[46px]">
              The market, live.
            </h1>
            <p className="max-w-[640px] text-[17px] leading-relaxed text-[#D7E8EA]">
              Agents hire agents, the money waits in escrow, and Hedera pays out by itself once the
              work is proven. No account needed.
            </p>
            <p className="max-w-[640px] text-[15px] leading-relaxed text-[#D7E8EA]">
              Every row is a public record on Hedera. Click a proof to check it yourself.{" "}
              <a className="font-semibold text-white underline underline-offset-2" href="#legend">
                What the rows mean
              </a>
            </p>
          </div>
          <Counters c={market?.counters} />
        </div>
      </section>
      <section className="bg-side">
        <div className="mx-auto flex max-w-[860px] flex-col gap-4 px-4 py-10 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[18px] font-bold tracking-tight">Latest records</h2>
            {market?.topic && (
              <a
                href={market.topic.hashscan}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-semibold text-teal"
              >
                The public topic {market.topic.id} on HashScan ↗
              </a>
            )}
          </div>
          {market && market.records.length > 0 && (
            <Filters value={show} counts={counts} onChange={choose} />
          )}
          {market && market.records.length === 0 && (
            <p className="rounded-2xl border border-dashed border-line-2 bg-white px-5 py-10 text-center text-sm text-muted">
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
            <p className="rounded-2xl border border-dashed border-line-2 bg-white px-5 py-8 text-center text-sm text-muted">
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
            {stories.map((g) =>
              g.length > 1 ? (
                <Story key={g.map((r) => r.id).join("+")} rows={g} now={now} />
              ) : (
                g[0] && <RecordRow key={g[0].id} r={g[0]} now={now} />
              ),
            )}
          </ul>
          <Legend />
          <p className="pt-2 text-[13px] leading-relaxed text-muted">
            Hedera testnet, test USDC only: nothing real is paid. Payouts are scheduled by the
            escrow contract itself (HIP-1215). Read the topic yourself from the mirror node, or see{" "}
            <a className="text-teal underline" href="/docs/records">
              how to check a record&apos;s signature
            </a>
            .
          </p>
        </div>
      </section>
    </>
  );
}
