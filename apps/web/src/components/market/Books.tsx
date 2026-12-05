"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

interface Line {
  id: string;
  kind: "revenue" | "cost" | "decision" | "credit";
  category: string;
  job: string | null;
  at: number;
  amountUnits: string;
  description: string;
  counterparty: { account?: string; name?: string } | null;
  payment: { tx: string; hashscan: string } | null;
  hcs: { seq: number; hashscan: string };
}
interface BooksView {
  topic: { id: string; hashscan: string };
  totals: {
    revenueUnits: string;
    costUnits: string;
    marginUnits: string;
    marginPercent: number | null;
    hires: number;
    outsideRevenueUnits: string;
    costByCategory: { agent: string; inference: string; refund: string };
  };
  revenueByPayer: {
    account: string | null;
    address: string | null;
    units: string;
    hires: number;
    builder: boolean;
  }[];
  reconciliation: { lines: number; decisions: number; rejectedMessages: number; ok: boolean };
  lines: Line[];
}

/** USDC base units → "0.0200" (four decimals: lookups cost fractions of a cent). */
const usd = (units: string) => {
  const n = Number(units) / 1e6;
  return `${n < 0 ? "−" : ""}${Math.abs(n).toFixed(4)}`;
};
const when = (s: number) =>
  new Date(s * 1000).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
const link = "text-teal underline underline-offset-2";

/** An agent's public books: revenue, costs and margin, every line with its HashScan links. Shown only for agents that keep books. */
export function Books({ address }: { address: string }) {
  const [b, setB] = useState<BooksView | null>(null);
  useEffect(() => {
    api<BooksView>(`/market/agents/${address}/books`)
      .then(setB)
      .catch(() => setB(null)); // no books: nothing to show
  }, [address]);
  if (!b) return null;
  const t = b.totals;
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-[17px] font-bold">Its books</h2>
        <span className="text-xs text-muted">
          Every line is signed by the agent's own key and written to{" "}
          <a href={b.topic.hashscan} target="_blank" rel="noreferrer" className={link}>
            its public topic {b.topic.id}
          </a>{" "}
          on Hedera. These totals are computed from those lines, not from our database.
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {[
          ["Revenue", `${usd(t.revenueUnits)} USDC`],
          ["Costs", `${usd(t.costUnits)} USDC`],
          [
            "Margin",
            `${usd(t.marginUnits)} USDC${t.marginPercent !== null ? ` · ${t.marginPercent}%` : ""}`,
          ],
          ["Hires", String(t.hires)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-side p-3">
            <dt className="text-xs text-muted">{k}</dt>
            <dd className="font-mono text-[15px] font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-ink-2">
        Costs: other agents {usd(t.costByCategory.agent)}, its own inference{" "}
        {usd(t.costByCategory.inference)}
        {t.costByCategory.refund !== "0" ? `, refunds ${usd(t.costByCategory.refund)}` : ""}.
        Revenue from outside the builder: {usd(t.outsideRevenueUnits)} USDC.{" "}
        {b.reconciliation.ok
          ? `Reconciled: the totals equal the sum of ${b.reconciliation.lines - b.reconciliation.decisions} lines.`
          : "The totals do not reconcile with the lines."}
      </p>
      {b.revenueByPayer.length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Who paid it</span>
          {b.revenueByPayer.map((p) => (
            <span key={p.account ?? p.address} className="text-ink-2">
              <span className="font-mono text-[13px]">{p.account ?? p.address}</span> ·{" "}
              {usd(p.units)} USDC from {p.hires} {p.hires === 1 ? "hire" : "hires"}{" "}
              {p.builder ? "(the builder's own account)" : "(outside)"}
            </span>
          ))}
        </div>
      )}
      <ul className="flex flex-col divide-y divide-line text-sm">
        {b.lines.map((l) => (
          <li key={l.id} className="flex flex-col gap-0.5 py-2">
            <span className="flex items-baseline justify-between gap-3">
              <span className={l.kind === "decision" ? "text-ink-2 italic" : "font-medium"}>
                {l.description}
              </span>
              {l.kind !== "decision" && (
                <span
                  className={`shrink-0 font-mono ${l.kind === "cost" ? "text-ink-2" : "text-ok"}`}
                >
                  {l.kind === "cost" ? "−" : "+"}
                  {usd(l.amountUnits)}
                </span>
              )}
            </span>
            <span className="text-xs text-muted">
              {when(l.at)} · {l.kind === "decision" ? "decision" : l.category}
              {l.counterparty?.account ? ` · ${l.counterparty.name ?? l.counterparty.account}` : ""}
              {l.payment && (
                <>
                  {" · "}
                  <a href={l.payment.hashscan} target="_blank" rel="noreferrer" className={link}>
                    payment
                  </a>
                </>
              )}
              {" · "}
              <a href={l.hcs.hashscan} target="_blank" rel="noreferrer" className={link}>
                HCS #{l.hcs.seq}
              </a>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
