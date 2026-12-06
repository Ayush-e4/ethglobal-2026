import type { ReactNode } from "react";
import { ChevronIcon } from "../icons";

/**
 * The one quiet "Details" under a card: closed by default, for the curious (and the judges).
 * Everything a person doesn't need to act lives here: names, records, proofs, terms.
 */
export function Details({
  children,
  label = "Details",
  className = "",
}: {
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <details className={`group/details text-[13px] text-ink-3 ${className}`}>
      <summary className="press flex min-h-11 cursor-pointer list-none items-center gap-1 self-start px-1 font-semibold text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronIcon
          size={14}
          className="transition-transform group-open/details:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-3 rounded-[18px] bg-white/80 px-4 py-3 leading-relaxed">
        {children}
      </div>
    </details>
  );
}

/** A trusted agent: one small check by its name (its full ENS name is in Details). */
export function VerifiedMark() {
  return (
    <span
      role="img"
      aria-label="Verified agent"
      title="Verified agent"
      className="inline-flex size-[18px] flex-none items-center justify-center rounded-full bg-violet text-white"
    >
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M20 6 9 17l-5-5"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/** A label and its value, inside Details. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <span className="text-muted">{label}</span>
      <span className="min-w-0 font-semibold text-ink-2 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}
