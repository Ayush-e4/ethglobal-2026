import { hashscanTx, rupeesOf, usdc } from "@/lib/api";
import { moneyLine, TONE_CLASS } from "@/lib/money";
import type { Status } from "./hire-steps";

/** Exact test USDC, trailing zeros dropped: 42333 → "0.042333". */
const exact = (units: bigint) =>
  (Number(units) / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");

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
  const link = "font-semibold text-teal underline underline-offset-2";
  return (
    <section
      aria-label="Payment"
      className="flex flex-col gap-1.5 rounded-xl border border-line bg-side px-3.5 py-3 text-[13px]"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[11px] font-bold tracking-wider text-muted uppercase">Payment</span>
        <span className="font-mono text-[15px] font-bold text-ink">{exact(total)} USDC</span>
      </div>
      <span className="text-ink-3">
        {p.priceUnits ? `${rupeesOf(p.priceUnits)} price + ` : ""}
        {usdc(p.feeUnits)} USDC {p.name}&apos;s fee
        {p.priceUnits ? " · testnet scale, ₹1 = 0.000001 USDC" : ""}
      </span>
      <span className={`font-semibold ${TONE_CLASS[tone]}`}>{where}</span>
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
