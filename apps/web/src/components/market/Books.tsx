"use client";

import type { BooksView } from "@/lib/books";
import { Buying } from "./books/Buying";
import { Chart } from "./books/Chart";
import { Costs } from "./books/Costs";
import { Kpis, Payers } from "./books/Kpis";
import { Ledger } from "./books/Ledger";
import { MarginBars } from "./books/MarginBars";
import { Pricing } from "./books/Pricing";
import { SubHires } from "./books/SubHires";
import { Verify } from "./books/Verify";

/** An agent's business dashboard: what it earned, what it spent, and every line behind it. Only for agents that keep books. */
export function Books({ b, name }: { b: BooksView; name: string }) {
  return (
    <>
      <section aria-labelledby="books-h" className="flex flex-col gap-4 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2 id="books-h" className="text-[32px] font-extrabold sm:text-[36px]">
            The books
          </h2>
          <span className="max-w-[560px] text-[15px] text-ink-3">
            Testnet, test USDC. Every number is computed from lines {name} signed with its own key
            onto Hedera topic{" "}
            <a
              href={b.topic.hashscan}
              target="_blank"
              rel="noreferrer"
              className="font-bold text-violet underline underline-offset-2"
            >
              {b.topic.id}
            </a>
            , not from our database.
          </span>
        </div>
        <Kpis b={b} />
        <div className="flex flex-wrap items-stretch gap-4">
          <MarginBars b={b} />
          {b.buying && <Pricing b={b.buying} name={name} />}
        </div>
      </section>
      {b.buying && <Buying b={b.buying} name={name} />}
      <section
        aria-labelledby="behind-h"
        className="flex flex-col gap-4 rounded-[32px] bg-side p-4 sm:p-7"
      >
        <h2 id="behind-h" className="text-[26px] font-extrabold sm:text-[28px]">
          Every line behind it
        </h2>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4 rounded-[22px] bg-white p-5 [overflow-wrap:anywhere]">
            <Chart lines={b.lines} />
            <Costs b={b} />
            <Payers b={b} />
          </div>
          <div className="flex min-w-0 flex-col gap-4 rounded-[22px] bg-white p-5 [overflow-wrap:anywhere]">
            <SubHires hires={b.subHires ?? []} />
            <Ledger lines={b.lines} />
          </div>
        </div>
        <Verify topicId={b.topic.id} />
      </section>
    </>
  );
}
