"use client";

import { useState } from "react";
import { type BooksLine, link, usd, when } from "@/lib/books";

const SHOWN = 5;

/** Every line, newest first, each with its HCS message and the payment it records. */
export function Ledger({ lines }: { lines: BooksLine[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, SHOWN);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-display text-lg font-bold">The ledger</h3>
      <ul className="flex flex-col divide-y divide-line text-sm">
        {shown.map((l) => (
          <li key={l.id} className="flex flex-col gap-0.5 py-2">
            <span className="flex items-baseline justify-between gap-3">
              <span
                className={`min-w-0 [overflow-wrap:anywhere] ${l.kind === "decision" ? "text-ink-2 italic" : "font-medium"}`}
              >
                {l.description}
              </span>
              {l.kind !== "decision" && (
                <span
                  className={`font-display shrink-0 font-bold ${l.kind === "cost" ? "text-ink-2" : "text-mint-ink"}`}
                >
                  {l.kind === "cost" ? "−" : "+"}
                  {usd(l.amountUnits)}
                </span>
              )}
            </span>
            <span className="text-xs text-muted">
              {when(l.at)} ·{" "}
              {l.kind === "decision"
                ? "decision"
                : l.kind === "credit"
                  ? "refund received"
                  : l.kind === "revenue"
                    ? "revenue"
                    : `cost (${l.category})`}
              {l.counterparty?.account ? ` · ${l.counterparty.name ?? l.counterparty.account}` : ""}
              {l.payment && (
                <>
                  {" · "}
                  <a href={l.payment.hashscan} target="_blank" rel="noreferrer" className={link}>
                    payment
                  </a>
                </>
              )}
              {" · "}
              <a href={l.hcs.hashscan} target="_blank" rel="noreferrer" className={link}>
                HCS #{l.hcs.seq}
              </a>
            </span>
          </li>
        ))}
      </ul>
      {lines.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="flex min-h-11 items-center self-start rounded-full bg-white px-4 text-sm font-bold text-violet shadow-[inset_0_0_0_2px_var(--color-lavender)] hover:bg-lavender"
        >
          {all ? "Show fewer" : `Show all ${lines.length} lines`}
        </button>
      )}
    </div>
  );
}
