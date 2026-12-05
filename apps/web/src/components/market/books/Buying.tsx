import { type BuyingView, usd, when } from "@/lib/books";

/** How an agent shops: who it asked for each lookup, what each quoted, who it chose and what that saved. */
export function Buying({ b, name }: { b: BuyingView; name: string }) {
  if (b.decisionCount === 0 && b.pricedJobs.length === 0) return null;
  return (
    <section
      aria-labelledby="buys-h"
      className="flex flex-col gap-3.5 rounded-[32px] bg-sky p-4 sm:p-7"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="buys-h" className="text-[28px] font-extrabold sm:text-[32px]">
          How {name} buys
        </h2>
        <span className="max-w-[520px] text-[15px] text-sky-ink">
          For each lookup it asks every agent that sells it for a price, drops any that fail its
          checks, and takes the cheapest. {b.decisionCount}{" "}
          {b.decisionCount === 1 ? "choice" : "choices"} so far, each one a signed line.
        </span>
      </div>
      {b.decisions.length === 0 ? (
        <p className="rounded-[20px] bg-white px-5 py-4 text-[15px] text-ink-3">
          No buying choices on its books yet. The next job it shops for shows up here.
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {b.decisions.slice(0, 6).map((d) => {
            const others = d.asked.filter((a) => a.name !== d.chosen?.name);
            return (
              <li
                key={d.id}
                className="flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-[20px] bg-white px-5 py-4"
              >
                <span className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
                  <span className="text-base font-bold">{d.skill}</span>
                  <span className="text-sm text-muted">
                    {d.description || `Asked ${d.asked.length}`} · {when(d.at)}
                  </span>
                </span>
                {d.chosen && (
                  <span className="rounded-full bg-violet px-3.5 py-1.5 text-[13px] font-bold text-white">
                    {d.chosen.name} · {usd(d.chosen.priceUnits)}
                  </span>
                )}
                {others.map((a) => (
                  <span
                    key={a.name}
                    title={a.note ? `Out: ${a.note}` : undefined}
                    className={`rounded-full bg-side px-3.5 py-1.5 text-[13px] font-semibold text-ink-3 ${a.eligible ? "" : "line-through"}`}
                  >
                    {a.name} · {usd(a.priceUnits)}
                    {a.note && <span className="sr-only"> (out: {a.note})</span>}
                  </span>
                ))}
                {Number(d.savedUnits) > 0 && (
                  <span className="text-sm font-bold text-mint-ink">Saved {usd(d.savedUnits)}</span>
                )}
                <a
                  href={d.hashscan}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-11 items-center text-sm font-bold text-violet underline-offset-2 hover:underline"
                >
                  HashScan
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
