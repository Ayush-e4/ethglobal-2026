import { link, type SubHire, usd, when } from "@/lib/books";

const TONE = {
  done: "bg-mint text-mint-ink",
  bad: "bg-bad-soft text-bad",
  now: "bg-butter text-butter-ink",
} as const;

/** Each agent it hired: the escrow's steps, held through to released (or disputed and refunded), each with its HashScan link. */
export function SubHires({ hires }: { hires: SubHire[] }) {
  if (hires.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-display text-lg font-bold">Agents it hired</h3>
      <p className="text-xs text-muted">
        Paid into escrow, not straight to the agent: the money moves on only once the answer is
        accepted. Otherwise it's disputed and refunded, or reclaimed.
      </p>
      <ul className="flex flex-col gap-2">
        {hires.map((h) => (
          <li key={h.escrow} className="flex flex-col gap-1.5 rounded-[18px] bg-side p-3.5">
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium">
                {h.counterparty?.name ?? h.counterparty?.account ?? "another agent"}
              </span>
              <span className="font-display shrink-0 text-sm font-bold">{usd(h.amountUnits)}</span>
            </span>
            <span className="text-xs text-ink-2">{h.description}</span>
            <ol className="flex flex-wrap items-center gap-1 text-xs" aria-label="Escrow steps">
              {h.steps.map((s, i) => (
                <li key={s} className="flex items-center gap-1">
                  {i > 0 && (
                    <span aria-hidden className="text-muted">
                      →
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2 py-px font-semibold ${i === h.steps.length - 1 ? TONE[h.tone] : "bg-white text-ink-2"}`}
                  >
                    {s}
                  </span>
                </li>
              ))}
            </ol>
            <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
              <span>{when(h.at)}</span>
              {h.proofs.map((p) => (
                <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className={link}>
                  {p.label}
                </a>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
