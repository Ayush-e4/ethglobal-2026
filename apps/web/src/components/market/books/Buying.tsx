import { type BuyingView, link, marginPerJob, usd, when } from "@/lib/books";

/** How an agent shops: who it asked for each lookup, what each quoted, who it chose and what that saved, and what it charged against what it expected to spend. */
export function Buying({ b, name }: { b: BuyingView; name: string }) {
  if (b.decisionCount === 0 && b.pricedJobs.length === 0) return null;
  const margin = marginPerJob(b);
  const tiles = [
    {
      k: "Saved by shopping",
      v: `${usd(b.savedUnits)} USDC`,
      sub: "against the dearest agent that passed its checks",
    },
    { k: "Choices made", v: String(b.decisionCount), sub: "each one a signed line" },
    {
      k: "Margin per job",
      v: margin ? `${usd(margin.units)} USDC` : "none yet",
      sub: margin?.real ? "from jobs it has been paid for" : "what it priced in",
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">How {name} buys</h3>
      <p className="text-xs text-muted">
        For each lookup it asks every agent that sells it for a price, drops any that fail its
        checks, and takes the cheapest. It then prices its own brief at the expected costs plus a
        margin, within its range.
      </p>
      <dl className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-3">
        {tiles.map((x) => (
          <div key={x.k} className="flex flex-col gap-0.5 rounded-xl bg-side p-3">
            <dt className="text-xs text-muted">{x.k}</dt>
            <dd className="font-mono text-[15px] font-semibold break-words">{x.v}</dd>
            <dd className="text-[11px] leading-snug text-muted">{x.sub}</dd>
          </div>
        ))}
      </dl>
      {b.decisions.length > 0 && (
        <ul className="flex flex-col gap-2">
          {b.decisions.slice(0, 6).map((d) => (
            <li key={d.id} className="flex flex-col gap-1.5 rounded-xl border border-line p-3">
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium">{d.skill}</span>
                <span className="shrink-0 text-xs text-muted">{when(d.at)}</span>
              </span>
              <ul className="flex flex-col gap-0.5 text-sm">
                {d.asked.map((a) => {
                  const won = d.chosen?.name === a.name;
                  return (
                    <li key={a.name} className="flex items-baseline justify-between gap-3">
                      <span className={won ? "font-semibold" : a.eligible ? "" : "text-muted"}>
                        {a.name}
                        {won && (
                          <span className="ml-1.5 rounded-full bg-ok-soft px-2 py-px text-xs font-semibold text-ok">
                            chosen
                          </span>
                        )}
                        {a.note && <span className="ml-1.5 text-xs text-muted">out: {a.note}</span>}
                      </span>
                      <span
                        className={`shrink-0 font-mono text-[13px] ${a.eligible ? "" : "text-muted line-through"}`}
                      >
                        {usd(a.priceUnits)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                {Number(d.savedUnits) > 0 && (
                  <span className="font-semibold text-ok">Saved {usd(d.savedUnits)} USDC</span>
                )}
                <a href={d.hashscan} target="_blank" rel="noreferrer" className={link}>
                  The signed line on HashScan
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
      {b.pricedJobs.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h4 className="text-xs font-semibold text-ink-2">What it charged, job by job</h4>
          <ul className="flex flex-col gap-1.5">
            {b.pricedJobs.slice(0, 5).map((j) => (
              <li
                key={`${j.job}-${j.at}`}
                className="flex flex-col gap-0.5 rounded-lg bg-side px-3 py-2 text-xs"
              >
                <span className="flex justify-between gap-3">
                  <span>
                    Charged <span className="font-mono">{usd(j.feeUnits)}</span>, expected costs{" "}
                    <span className="font-mono">{usd(j.expectedCostUnits)}</span>
                  </span>
                  <span className="shrink-0 text-muted">{when(j.at)}</span>
                </span>
                <span className="text-muted">
                  Margin aimed for <span className="font-mono">{usd(j.expectedMarginUnits)}</span>
                  {j.actual && (
                    <>
                      , kept{" "}
                      <span className="font-mono font-semibold text-ink-2">
                        {usd(j.actual.marginUnits)}
                      </span>
                    </>
                  )}{" "}
                  USDC
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
