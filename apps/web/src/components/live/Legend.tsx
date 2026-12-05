import { KIND } from "./kinds";

const SHOWN = ["listing", "auction", "hire", "delivery", "payout", "subhire", "rating"] as const;

/** A short legend: what each kind of record is, and what a proof link lets you check. */
export function Legend() {
  return (
    <section id="legend" aria-labelledby="legend-h" className="scroll-mt-24">
      <h2 id="legend-h" className="text-[18px] font-bold tracking-tight">
        What the rows mean
      </h2>
      <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
        {SHOWN.map((k) => (
          <li
            key={k}
            className="flex items-start gap-3 rounded-2xl border border-line bg-white p-3.5"
          >
            <span
              className={`inline-flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold ${KIND[k].look}`}
            >
              {KIND[k].icon}
              {KIND[k].name}
            </span>
            <span className="text-[13.5px] leading-snug text-ink-2">{KIND[k].means}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13.5px] leading-relaxed text-ink-2">
        <b>Proof links</b> open the record itself: <i>escrow payment on HashScan</i> is the
        transaction that moved the USDC, <i>HCS record</i> is the signed message on the public
        topic, <i>escrow contract</i> is the contract that holds and pays out. Everything is on
        Hedera testnet and paid in test USDC: nothing real moves.
      </p>
    </section>
  );
}
