import { type BuyingView, marginPerJob, usd, when } from "@/lib/books";

/** How it prices its work: expected costs plus a margin, from its latest priced job, and the jobs before it. */
export function Pricing({ b, name }: { b: BuyingView; name: string }) {
  const latest = b.pricedJobs[0];
  if (!latest) return null;
  const margin = marginPerJob(b);
  return (
    <section
      aria-labelledby="pricing-h"
      className="flex min-w-0 flex-[1_1_320px] flex-col gap-3 rounded-[28px] bg-butter p-5 sm:p-6"
    >
      <h3 id="pricing-h" className="font-display text-[22px] font-bold">
        How it prices a job
      </h3>
      <p className="text-[15px] leading-relaxed text-butter-ink">
        Cost plus margin. {name} adds up the cheapest supplier for each lookup and its model calls,
        then adds its margin, within its range.
      </p>
      <dl className="flex flex-col gap-2 rounded-[18px] bg-white p-4 text-[15px]">
        <div className="flex justify-between gap-3">
          <dt>Expected costs</dt>
          <dd className="font-bold">{usd(latest.expectedCostUnits)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Margin</dt>
          <dd className="font-bold">{usd(latest.expectedMarginUnits)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-t-2 border-side pt-2">
          <dt className="font-bold">Its price</dt>
          <dd className="font-display text-xl font-extrabold">{usd(latest.feeUnits)}</dd>
        </div>
      </dl>
      <span className="text-[13px] text-butter-ink">
        Latest, {when(latest.at)}.
        {margin &&
          ` Margin per job: ${usd(margin.units)} test USDC, ${margin.real ? "from jobs it has been paid for" : "what it priced in"}.`}
      </span>
      {b.pricedJobs.length > 1 && (
        <details className="rounded-[18px] bg-white/60 px-4 text-[13px] text-butter-ink">
          <summary className="flex min-h-11 cursor-pointer items-center font-bold">
            What it charged, job by job
          </summary>
          <ul className="flex flex-col gap-1.5 pb-3">
            {b.pricedJobs.slice(0, 5).map((j) => (
              <li key={`${j.job}-${j.at}`} className="flex flex-col">
                <span>
                  Charged <b>{usd(j.feeUnits)}</b>, expected costs {usd(j.expectedCostUnits)},
                  margin aimed for {usd(j.expectedMarginUnits)}
                  {j.actual && (
                    <>
                      , kept <b>{usd(j.actual.marginUnits)}</b>
                    </>
                  )}
                </span>
                <span className="text-xs">{when(j.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
