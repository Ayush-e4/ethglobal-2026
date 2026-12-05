import { hashscanTx, rupeesOf, usdc } from "@/lib/api";
import { moneyLine, type TONE_CLASS } from "@/lib/money";
import type { Status } from "./hire-steps";

/** Exact test USDC, trailing zeros dropped: 42333 → "0.042333". */
const exact = (units: bigint) =>
  (Number(units) / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");

/** Money states wear the stall colours: waiting is butter, paid is mint, info is sky, a problem is peach. */
const FILL: Record<keyof typeof TONE_CLASS, string> = {
  now: "bg-butter text-butter-ink",
  ok: "bg-mint text-mint-ink",
  calm: "bg-sky text-sky-ink",
  bad: "bg-peach text-peach-ink",
};

/**
 * The payment, as a receipt: what was paid (price + the agent's fee, at testnet scale),
 * where the money is now, and the proof: the transaction on HashScan. (Its records on the
 * market's public topic are on the job's receipt page.)
 */
export function PaymentReceipt(p: {
  feeUnits: string;
  priceUnits: string | null;
  payTx: string | null;
  status: Status;
  name: string;
  undo?: boolean; // the undo window is open
}) {
  const total = BigInt(p.feeUnits) + BigInt(p.priceUnits ?? "0");
  const [where, tone] = moneyLine(p.status, p.name, { undo: p.undo });
  const link = "font-bold underline underline-offset-2";
  return (
    <section
      aria-label="Payment"
      className={`flex flex-col gap-1.5 rounded-[18px] px-4 py-3.5 text-[13px] ${FILL[tone]}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-bold tracking-[0.06em] uppercase">Payment</span>
        <span className="font-display text-xl font-extrabold text-ink">
          {exact(total)} <span className="font-sans text-xs font-semibold">test USDC</span>
        </span>
      </div>
      <span>
        {p.priceUnits ? `${rupeesOf(p.priceUnits)} price + ` : ""}
        {usdc(p.feeUnits)} USDC {p.name}&apos;s fee
        {p.priceUnits ? " · testnet scale, ₹1 = 0.000001 USDC" : ""}
      </span>
      <span className="font-bold text-ink">{where}</span>
      {p.payTx && (
        <span className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5">
          <a className={link} href={hashscanTx(p.payTx)} target="_blank" rel="noreferrer">
            See it on Hedera ↗
          </a>
        </span>
      )}
    </section>
  );
}
