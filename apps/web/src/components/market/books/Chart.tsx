import { type BooksLine, cumulative, usd, when } from "@/lib/books";

const W = 600;
const H = 170;
const PAD = { l: 8, r: 8, t: 10, b: 20 };

/** Cumulative revenue against cost over time: a step line for each, drawn inline (no chart library). */
export function Chart({ lines }: { lines: BooksLine[] }) {
  const pts = cumulative(lines);
  if (pts.length < 2) return null;
  const t0 = pts[0]?.at ?? 0;
  const t1 = pts.at(-1)?.at ?? 0;
  const top = Math.max(1, ...pts.map((p) => Math.max(p.revenue, p.cost)));
  const x = (i: number, at: number) =>
    PAD.l +
    (W - PAD.l - PAD.r) * (t1 > t0 ? (at - t0) / (t1 - t0) : i / Math.max(1, pts.length - 1));
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / top);
  const path = (key: "revenue" | "cost") =>
    pts
      .map((p, i) => {
        const px = x(i, p.at);
        return i === 0 ? `M${px},${y(p[key])}` : `H${px}V${y(p[key])}`;
      })
      .join("");
  const last = pts.at(-1);
  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted">
        <span className="font-display text-lg font-bold text-ink">
          Revenue vs cost, running total
        </span>
        <span className="flex gap-3">
          <span className="font-semibold text-mint-ink">
            <span aria-hidden>━</span> revenue
          </span>
          <span className="font-semibold text-butter-ink">
            <span aria-hidden>━</span> cost
          </span>
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Running totals from ${when(t0)} to ${when(t1)}: revenue ${usd(last?.revenue ?? 0)} USDC, cost ${usd(last?.cost ?? 0)} USDC`}
        className="h-auto w-full rounded-[18px] bg-side"
      >
        <title>Cumulative revenue and cost in USDC</title>
        <line
          x1={PAD.l}
          x2={W - PAD.r}
          y1={y(0)}
          y2={y(0)}
          stroke="var(--color-line-2)"
          strokeWidth="1"
        />
        <text x={PAD.l} y={PAD.t + 4} fontSize="10" fill="var(--color-muted)">
          {usd(top)}
        </text>
        <path
          d={path("cost")}
          fill="none"
          stroke="var(--color-saffron-ink)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <path
          d={path("revenue")}
          fill="none"
          stroke="var(--color-ok)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <text x={PAD.l} y={H - 5} fontSize="10" fill="var(--color-muted)">
          {when(t0)}
        </text>
        <text x={W - PAD.r} y={H - 5} fontSize="10" textAnchor="end" fill="var(--color-muted)">
          {when(t1)}
        </text>
      </svg>
    </figure>
  );
}
