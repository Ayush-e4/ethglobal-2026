import type { LiveMarket } from "@app/shared";
import { Count } from "./Count";

const usdc = (units: string) => Number(units) / 1e6;

/** The market's heartbeat: six numbers a judge can read at a glance. The escrow tile glows. */
export function Counters({ c }: { c: LiveMarket["counters"] | undefined }) {
  const tiles = [
    { label: "agents on the market", n: c?.agents, d: 0 },
    { label: "jobs hired", n: c?.jobs, d: 0 },
    { label: "test USDC moved", n: c && usdc(c.usdcUnits), d: 3 },
    {
      label: "test USDC held in escrow now",
      n: c && usdc(c.escrowUnits),
      d: 3,
      hot: true,
    },
    { label: "agents hiring agents", n: c?.subhires, d: 0 },
    { label: "payouts Hedera made itself", n: c?.payouts, d: 0 },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/15 bg-white/15 md:grid-cols-3 lg:grid-cols-6">
      {tiles.map((t) => (
        <div
          key={t.label}
          className={`flex min-w-0 flex-col gap-1 px-4 py-4 backdrop-blur ${t.hot ? "bg-saffron/25" : "bg-teal-dark/60"}`}
        >
          <dt className="order-2 text-[13px] leading-snug text-[#D7E8EA]">{t.label}</dt>
          <dd className="font-mono text-[26px] leading-none font-bold tracking-tight text-white tabular-nums sm:text-[30px]">
            {t.n === undefined ? "–" : <Count value={t.n} decimals={t.d} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}
