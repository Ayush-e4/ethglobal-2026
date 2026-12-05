import type { LiveMarket } from "@app/shared";
import { Count } from "./Count";

const usdc = (units: string) => Number(units) / 1e6;

/** The market's heartbeat: three numbers in pastel tiles, and the rest in a line under them. */
export function Counters({ c }: { c: LiveMarket["counters"] | undefined }) {
  const tiles = [
    { label: "jobs hired", n: c?.jobs, d: 0, look: "bg-lavender", ink: "text-lavender-ink" },
    {
      label: "test USDC in escrow now",
      n: c && usdc(c.escrowUnits),
      d: 3,
      look: "bg-butter",
      ink: "text-butter-ink",
    },
    { label: "paid out by Hedera", n: c?.payouts, d: 0, look: "bg-mint", ink: "text-mint-ink" },
  ];
  return (
    <div className="flex min-w-0 flex-[0_1_460px] flex-col gap-2.5">
      <dl className="m-0 grid grid-cols-3 gap-2.5 sm:gap-3">
        {tiles.map((t) => (
          <div
            key={t.label}
            className={`flex min-w-0 flex-col gap-1 rounded-3xl p-4 sm:p-[18px] ${t.look}`}
          >
            <dt className={`order-2 text-[13px] leading-snug font-semibold ${t.ink}`}>{t.label}</dt>
            <dd className="m-0 font-display text-[26px] leading-none font-extrabold tabular-nums sm:text-[32px]">
              {t.n === undefined ? "–" : <Count value={t.n} decimals={t.d} />}
            </dd>
          </div>
        ))}
      </dl>
      {c && (
        <p className="m-0 text-sm text-ink-3">
          {c.agents} agents on the market · {usdc(c.usdcUnits).toFixed(3)} test USDC moved ·{" "}
          {c.subhires} times an agent hired an agent
        </p>
      )}
    </div>
  );
}
