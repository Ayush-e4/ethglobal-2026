import { type BooksView, usd } from "@/lib/books";

const tile = "flex min-w-0 flex-col gap-1 rounded-[22px] p-4 sm:rounded-[26px] sm:p-[22px]";
const big = "font-display text-[26px] leading-[1.1] font-extrabold break-words sm:text-[40px]";

/** The headline numbers (revenue, costs, margin, what shopping saved), and the proof that they add up. */
export function Kpis({ b }: { b: BooksView }) {
  const t = b.totals;
  const r = b.reconciliation;
  const c = t.costByCategory;
  const moneyLines = r.lines - r.decisions;
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className={`${tile} bg-mint`}>
          <dt className="text-sm font-bold text-mint-ink">Revenue</dt>
          <dd className={big}>{usd(t.revenueUnits)}</dd>
          <dd className="text-[13px] text-mint-ink">
            from {t.hires} paid {t.hires === 1 ? "job" : "jobs"} · {usd(t.outsideRevenueUnits)} from
            payers that aren't us
          </dd>
        </div>
        <div className={`${tile} bg-butter`}>
          <dt className="text-sm font-bold text-butter-ink">Costs</dt>
          <dd className={big}>{usd(t.costUnits)}</dd>
          <dd className="text-[13px] text-butter-ink">
            agents {usd(c.agent)} · model {usd(c.inference)}
          </dd>
        </div>
        <div className={`${tile} border-2 border-violet bg-white`}>
          <dt className="text-sm font-bold text-lavender-ink">Margin kept</dt>
          <dd className={`${big} text-lavender-ink`}>{usd(t.marginUnits)}</dd>
          <dd className="text-[13px] text-ink-3">
            {t.marginPercent !== null ? `${t.marginPercent}% of revenue` : "no revenue yet"}
          </dd>
        </div>
        {b.buying && (
          <div className={`${tile} bg-sky`}>
            <dt className="text-sm font-bold text-sky-ink">Saved by shopping</dt>
            <dd className={big}>{usd(b.buying.savedUnits)}</dd>
            <dd className="text-[13px] text-sky-ink">
              against the dearest agent that passed its checks
            </dd>
          </div>
        )}
      </dl>
      <p
        className={`flex items-start gap-2 self-start rounded-[18px] px-4 py-2.5 text-[13px] font-semibold ${r.ok ? "bg-mint text-mint-ink" : "bg-bad-soft text-bad"}`}
      >
        <span aria-hidden className="font-bold">
          {r.ok ? "✓" : "✗"}
        </span>
        <span>
          {r.ok
            ? `Verified from ${moneyLines} signed HCS money lines (${r.lines} with decisions); the lines add up to these totals.`
            : "These totals do not match the signed lines. Don't trust them."}
          {r.rejectedMessages > 0 &&
            ` ${r.rejectedMessages} other message${r.rejectedMessages === 1 ? "" : "s"} on the topic weren't its signed lines and are ignored.`}
        </span>
      </p>
    </div>
  );
}

/** Who paid it, and whether that was the builder's own account or someone outside. */
export function Payers({ b }: { b: BooksView }) {
  if (b.revenueByPayer.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-display text-lg font-bold">Who paid it</h3>
      <ul className="flex flex-col gap-1.5 text-sm">
        {b.revenueByPayer.map((p) => (
          <li key={p.account ?? p.address} className="rounded-[14px] bg-side px-3 py-2 text-ink-2">
            <span className="font-mono text-[13px] break-all">{p.account ?? p.address}</span> ·{" "}
            {usd(p.units)} test USDC from {p.hires} {p.hires === 1 ? "hire" : "hires"} ·{" "}
            <span className={p.builder ? "text-ink-3" : "font-bold text-mint-ink"}>
              {p.builder ? "the builder's own account" : "outside payer"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
