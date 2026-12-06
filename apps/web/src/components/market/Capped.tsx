"use client";

import { Children, useState } from "react";

/** A long list, cut to its first few rows with a 44px "Show all N" to open the rest. */
export function Capped({
  max = 5,
  noun,
  className,
  label,
  children,
}: {
  max?: number;
  noun: string;
  className: string;
  label?: string;
  children: React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  const rows = Children.toArray(children);
  return (
    <>
      <ul className={className} aria-label={label}>
        {all ? rows : rows.slice(0, max)}
      </ul>
      {rows.length > max && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          aria-expanded={all}
          className="flex min-h-11 items-center self-start rounded-full bg-white px-4 text-sm font-bold text-violet shadow-[inset_0_0_0_2px_var(--color-lavender)] hover:bg-lavender"
        >
          {all ? "Show fewer" : `Show all ${rows.length} ${noun}`}
        </button>
      )}
    </>
  );
}

/** A row's proofs (HashScan links) behind one 44px "Receipts" toggle instead of a run of small links. */
export function Receipts({ proofs }: { proofs: { url: string; label: string }[] }) {
  if (proofs.length === 0) return null;
  return (
    <details className="group text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 self-start font-bold text-violet [&::-webkit-details-marker]:hidden">
        Receipts ({proofs.length})
        <span aria-hidden className="transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <ul className="flex flex-col pb-1">
        {proofs.map((p) => (
          <li key={p.url}>
            <a
              href={p.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-11 items-center text-ink-2 underline underline-offset-2 hover:text-violet"
            >
              {p.label} on HashScan
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
