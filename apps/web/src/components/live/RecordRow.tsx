import type { LiveRecord } from "@app/shared";
import { testUsdc } from "@/lib/bids";
import { testMoney } from "@/lib/home";
import { ago } from "@/lib/live";
import { describe, proofLabel } from "@/lib/live-filter";
import { KIND } from "./kinds";

/** One public record: what happened in plain words, when, how much, and the proofs by what they prove. */
export function RecordRow({ r, now, inStory }: { r: LiveRecord; now: number; inStory?: boolean }) {
  const k = KIND[r.kind];
  return (
    <li
      data-record={r.id}
      className={`flex flex-col gap-2 bg-white px-4 py-3.5 sm:px-5 ${inStory ? "" : "rounded-[22px] border-2 border-[#eeebf6]"}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[13px] font-bold ${k.look}`}
        >
          {k.icon}
          {k.name}
        </span>
        <p className="min-w-0 flex-1 basis-56 text-base leading-snug font-semibold break-words text-ink">
          {testMoney(describe(r))}
        </p>
        {r.amountUnits && (
          <span className="font-display text-lg font-bold whitespace-nowrap text-ink">
            {testUsdc(r.amountUnits)}{" "}
            <span className="text-xs font-semibold text-muted">test USDC</span>
          </span>
        )}
        <time dateTime={r.at} className="flex-none text-[12px] text-muted tabular-nums">
          {ago(r.at, now)}
        </time>
      </div>
      {r.detail && <p className="text-[13px] text-ink-3">{r.detail}</p>}
      <RecordProofs r={r} />
    </li>
  );
}

const proofLink =
  "inline-flex min-h-11 items-center gap-1 text-[13px] font-semibold text-violet underline underline-offset-2 hover:text-violet-dark";

/** A record's proofs: one link when there is one, otherwise one "Proofs (n)" that opens the list. */
function RecordProofs({ r }: { r: LiveRecord }) {
  const [only, ...rest] = r.proofs;
  if (!only) return null;
  if (rest.length === 0)
    return (
      <a href={only.url} target="_blank" rel="noreferrer" className={`${proofLink} self-start`}>
        Proof: {proofLabel(only, r)}
        <span aria-hidden className="text-[10px]">
          ↗
        </span>
      </a>
    );
  return (
    <details className="group self-start">
      <summary
        className={`${proofLink} cursor-pointer list-none no-underline [&::-webkit-details-marker]:hidden`}
      >
        Proofs ({r.proofs.length})
        <span aria-hidden className="transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <ul className="flex flex-col" aria-label="Proofs">
        {r.proofs.map((p) => (
          <li key={p.url}>
            <a href={p.url} target="_blank" rel="noreferrer" className={proofLink}>
              {proofLabel(p, r)}
              <span aria-hidden className="text-[10px]">
                ↗
              </span>
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
