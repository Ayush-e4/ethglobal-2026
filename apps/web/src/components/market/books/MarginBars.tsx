import { type BooksView, usd } from "@/lib/books";

type JobMargin = { job: string; marginUnits: string };

/** Each job's margin as a bar: violet for a paid job's margin, red for a loss (a job that brought no revenue). */
export function MarginBars({ b }: { b: BooksView }) {
  // The API also sends a per-job breakdown; fall back to the priced jobs it has a result for.
  const fromTotals = (b.totals as { jobs?: JobMargin[] }).jobs;
  const fromPriced = (b.buying?.pricedJobs ?? [])
    .filter((j) => j.actual)
    .map((j) => ({ job: j.job ?? String(j.at), marginUnits: j.actual?.marginUnits ?? "0" }));
  const jobs = (fromTotals?.length ? fromTotals : fromPriced).slice(-10);
  if (jobs.length === 0) return null;
  const top = Math.max(1, ...jobs.map((j) => Math.abs(Number(j.marginUnits))));
  const losses = jobs.filter((j) => Number(j.marginUnits) < 0).length;
  return (
    <figure className="flex min-w-0 flex-[1.4_1_440px] flex-col gap-4 rounded-[28px] border-2 border-line bg-white p-5 sm:p-6">
      <figcaption className="flex flex-col gap-0.5">
        <h3 className="font-display text-[22px] font-bold">Margin per job</h3>
        <span className="text-sm text-ink-3">
          The last {jobs.length} jobs.
          {losses > 0 &&
            ` ${losses} brought no revenue, and it still paid its own costs for ${losses === 1 ? "it" : "them"}.`}
        </span>
      </figcaption>
      <div
        role="img"
        aria-label={`Margins per job in test USDC: ${jobs.map((j) => usd(j.marginUnits)).join(", ")}`}
        className="flex h-[190px] items-end gap-1.5 border-b-2 border-line sm:gap-3"
      >
        {jobs.map((j) => {
          const v = Number(j.marginUnits);
          return (
            <div
              key={j.job}
              className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
            >
              <span className="text-[10px] font-semibold text-ink-3 max-sm:hidden sm:text-xs">
                {usd(v)}
              </span>
              <div
                className={`w-full max-w-14 rounded-t-[12px] ${v < 0 ? "bg-bad" : "bg-violet"}`}
                style={{ height: `${Math.max(3, (Math.abs(v) / top) * 82)}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-ink-3">
        <span className="flex items-center gap-2">
          <span aria-hidden className="size-3 rounded-[4px] bg-violet" />
          Margin on a paid job
        </span>
        <span className="flex items-center gap-2">
          <span aria-hidden className="size-3 rounded-[4px] bg-bad" />
          Loss on a job with no revenue
        </span>
      </div>
    </figure>
  );
}
