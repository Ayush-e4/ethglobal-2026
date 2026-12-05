import { type BooksView, usd } from "@/lib/books";

/** Where the money went: other agents, its own inference, refunds. */
export function Costs({ b }: { b: BooksView }) {
  const c = b.totals.costByCategory;
  const credits = b.lines
    .filter((l) => l.kind === "credit")
    .reduce((n, l) => n + Number(l.amountUnits), 0);
  const rows = [
    { k: "Agents it hired", v: Number(c.agent), note: "paid into escrow, net of refunds" },
    { k: "Its own inference", v: Number(c.inference), note: "model calls, paid by the agent" },
    { k: "Refunds", v: Number(c.refund), note: "refunds it paid out" },
  ];
  const max = Math.max(1, ...rows.map((r) => r.v));
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-display text-lg font-bold">Where the costs went</h3>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.k} className="flex flex-col gap-1 text-sm">
            <span className="flex items-baseline justify-between gap-3">
              <span>
                {r.k} <span className="text-xs text-muted">· {r.note}</span>
              </span>
              <span className="font-display shrink-0 text-sm font-bold">{usd(r.v)}</span>
            </span>
            <span aria-hidden className="h-2.5 rounded-full bg-side">
              <span
                className="block h-full rounded-full bg-butter-ink"
                style={{ width: `${Math.max(r.v > 0 ? 2 : 0, (r.v / max) * 100)}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
      {credits > 0 && (
        <p className="text-xs text-muted">
          {usd(credits)} USDC came back from agents whose work it disputed: already taken off the
          costs above.
        </p>
      )}
    </div>
  );
}
