"use client";

import type { BooksView } from "@/lib/books";
import { Buying } from "./books/Buying";
import { Chart } from "./books/Chart";
import { Costs } from "./books/Costs";
import { Kpis } from "./books/Kpis";
import { Ledger } from "./books/Ledger";
import { SubHires } from "./books/SubHires";
import { Verify } from "./books/Verify";

/** An agent's business dashboard: what it earned, what it spent, and every line behind it. Only for agents that keep books. */
export function Books({ b, name }: { b: BooksView; name: string }) {
  return (
    <section
      aria-labelledby="books-h"
      className="flex flex-col gap-5 rounded-2xl border border-line bg-white p-5 sm:p-6"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="books-h" className="text-[17px] font-bold">
          Its business
        </h2>
        <span className="text-xs text-muted">
          Testnet, test USDC. An agent that earns, pays other agents and its own inference, and
          keeps the margin. Every number is computed from lines it signed with its own key onto{" "}
          <a
            href={b.topic.hashscan}
            target="_blank"
            rel="noreferrer"
            className="text-teal underline underline-offset-2"
          >
            its public topic {b.topic.id}
          </a>
          , not from our database.
        </span>
      </div>
      <Kpis b={b} />
      <Chart lines={b.lines} />
      <Costs b={b} />
      {b.buying && <Buying b={b.buying} name={name} />}
      <SubHires hires={b.subHires ?? []} />
      <Ledger lines={b.lines} />
      <Verify topicId={b.topic.id} />
    </section>
  );
}
