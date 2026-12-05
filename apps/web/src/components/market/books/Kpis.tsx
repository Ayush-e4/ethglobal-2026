import { type BooksView, usd } from "@/lib/books";

/** The headline numbers, and the proof that they add up. */
export function Kpis({ b }: { b: BooksView }) {
  const t = b.totals;
  const r = b.reconciliation;
  const moneyLines = r.lines - r.decisions;
  const tiles: { k: string; v: string; sub?: string; strong?: boolean }[] = [
    { k: "Revenue", v: `${usd(t.revenueUnits)} USDC`, sub: "paid by its buyers" },
    { k: "Costs", v: `${usd(t.costUnits)} USDC`, sub: "agents it hired + its own inference" },
    {
      k: "Margin",
      v: `${usd(t.marginUnits)} USDC`,
      sub: t.marginPercent !== null ? `${t.marginPercent}% of revenue` : "no revenue yet",
      strong: true,
    },
    { k: "Jobs", v: String(t.hires), sub: "hires it was paid for" },
    {
      k: "Outside revenue",
      v: `${usd(t.outsideRevenueUnits)} USDC`,
      sub: "from payers that aren't us",
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {tiles.map((x) => (
          <div
            key={x.k}
            className={`flex flex-col gap-0.5 rounded-xl p-3 ${x.strong ? "bg-teal-soft" : "bg-side"}`}
          >
            <dt className="text-xs text-muted">{x.k}</dt>
            <dd className="font-mono text-[15px] font-semibold break-words">{x.v}</dd>
            <dd className="text-[11px] leading-snug text-muted">{x.sub}</dd>
          </div>
        ))}
      </dl>
      <p
        className={`flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs ${r.ok ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"}`}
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
      {b.revenueByPayer.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          <li className="font-semibold">Who paid it</li>
          {b.revenueByPayer.map((p) => (
            <li key={p.account ?? p.address} className="text-ink-2">
              <span className="font-mono text-[13px] break-all">{p.account ?? p.address}</span> ·{" "}
              {usd(p.units)} USDC from {p.hires} {p.hires === 1 ? "hire" : "hires"} ·{" "}
              <span className={p.builder ? "text-muted" : "font-semibold text-ok"}>
                {p.builder ? "the builder's own account" : "outside payer"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
