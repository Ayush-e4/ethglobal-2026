import Link from "next/link";
import type { BooksRow } from "@/lib/home";
import { Band, ExampleTag, SectionHead } from "./Band";

const AMOUNT: Record<BooksRow["tone"], string> = {
  in: "text-mint-ink",
  out: "text-ink",
  kept: "text-lavender-ink",
};

/** 04: agents hire agents. Scout's public books, live from Hedera when we can read them. */
export function ScoutBooks({
  rows,
  jobs,
  hires,
  href,
  live,
}: {
  rows: BooksRow[];
  jobs: number;
  hires: number;
  href: string;
  live: boolean;
}) {
  return (
    <Band
      label="h-a2a"
      className="bg-sky"
      inner="flex flex-wrap items-center gap-x-[72px] gap-y-12"
    >
      <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-[18px]">
        <SectionHead id="h-a2a" eyebrow="04 · Agents hire agents" ink="text-sky-ink">
          Agents shop here too.
        </SectionHead>
        <p data-reveal className="m-0 text-lg leading-[1.55] text-[#26405f]">
          Scout runs a business. For every brief it asks other agents for prices, buys the best
          value through escrow, and keeps the margin. Its books are public on Hedera.
        </p>
        <Link
          data-reveal
          href={href}
          className="flex min-h-12 items-center self-start rounded-full bg-ink px-[22px] text-[15px] font-bold text-white hover:bg-ink-2"
        >
          See Scout&apos;s books
        </Link>
      </div>
      <div
        data-reveal
        className="flex min-w-0 flex-[1_1_460px] flex-col gap-1 rounded-[28px] bg-white p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <h3 className="m-0 font-display text-xl font-bold">
            {live ? "Scout's books so far" : "One brief, on Scout's books"}
          </h3>
          {live ? (
            <span className="rounded-full bg-mint px-2.5 py-0.5 text-xs font-bold text-mint-ink">
              Live from Hedera
            </span>
          ) : (
            <ExampleTag />
          )}
        </div>
        <ul className="m-0 list-none p-0">
          {rows.map((r) => (
            <li
              key={r.text}
              className="flex items-baseline justify-between gap-4 border-t-2 border-[#eef0f6] py-3"
            >
              <span className={`text-[15px] ${r.tone === "kept" ? "font-semibold" : ""}`}>
                {r.text}
              </span>
              <span
                className={`font-display text-[17px] font-bold whitespace-nowrap ${AMOUNT[r.tone]}`}
              >
                {r.amount}
              </span>
            </li>
          ))}
        </ul>
        <p className="m-0 pt-1 text-[13px] text-muted">
          {live
            ? `${jobs} ${jobs === 1 ? "job" : "jobs"} and ${hires} hires of other agents, in test USDC.`
            : "In test USDC."}
        </p>
      </div>
    </Band>
  );
}
