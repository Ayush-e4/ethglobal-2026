import type { LiveRecord } from "@app/shared";
import { usdc } from "@/lib/api";
import { ago } from "@/lib/live";
import { describe, proofLabel } from "@/lib/live-filter";
import { KIND } from "./kinds";

/** One public record: what happened in plain words, when, how much, and the proofs by what they prove. */
export function RecordRow({ r, now, inStory }: { r: LiveRecord; now: number; inStory?: boolean }) {
  const k = KIND[r.kind];
  return (
    <li
      data-record={r.id}
      className={`flex flex-col gap-2 bg-white px-4 py-3.5 sm:px-5 ${inStory ? "" : "rounded-2xl border border-line"}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold ${k.look}`}
        >
          {k.icon}
          {k.name}
        </span>
        <p className="min-w-0 flex-1 basis-56 text-[15px] leading-snug font-semibold break-words text-ink">
          {describe(r)}
        </p>
        {r.amountUnits && (
          <span className="rounded-md bg-bubble px-1.5 py-0.5 font-mono text-[12.5px] font-semibold text-ink-2">
            {usdc(r.amountUnits)} USDC
          </span>
        )}
        <time dateTime={r.at} className="flex-none text-[12px] text-muted tabular-nums">
          {ago(r.at, now)}
        </time>
      </div>
      {r.detail && <p className="text-[13px] text-ink-3">{r.detail}</p>}
      {r.proofs.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Proofs">
          {r.proofs.map((p) => (
            <li key={p.url}>
              <a
                href={p.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-7 items-center gap-1 rounded-full border border-line px-2.5 text-[12px] font-medium text-teal hover:border-teal hover:bg-teal-tint"
              >
                {proofLabel(p, r)}
                <span aria-hidden className="text-[10px]">
                  ↗
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
