"use client";

import { useEffect, useState } from "react";

type Row = {
  id: string;
  label: string;
  balance: number | null;
  floor: number;
  status: "ok" | "low" | "unknown";
  lastTopUp: string | null;
};
type Eth = { address: string; balance: number | null; floor: number; status: Row["status"] };
type Balances = { enabled: boolean; topUps?: boolean; accounts?: Row[]; eth?: Eth | null };

const HASHSCAN = "https://hashscan.io/testnet/account";
const tone = (s: Row["status"]) =>
  s === "ok" ? "text-ok" : s === "low" ? "font-semibold text-bad" : "text-muted";

/** The HBAR every gas-paying account holds, and the Sepolia ETH the swap agent spends. */
export function GasBalances() {
  const [data, setData] = useState<Balances | null>(null);

  useEffect(() => {
    const load = () =>
      fetch("/api/status/balances", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<Balances>) : null))
        .then(setData)
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  if (!data?.enabled || !data.accounts?.length) return null;
  return (
    <>
      <h2>Gas</h2>
      <p>
        Every account that pays network fees, checked every few minutes
        {data.topUps ? " and topped up automatically when it runs low" : ""}.
      </p>
      <ul className="not-prose divide-y divide-line overflow-hidden rounded-2xl border border-line">
        {data.accounts.map((a) => (
          <li key={a.id} className="flex items-center gap-4 bg-white px-5 py-3 text-sm">
            <span className="flex min-w-0 flex-1 flex-col">
              <a className="font-semibold" href={`${HASHSCAN}/${a.id}`}>
                {a.label}
              </a>
              <span className="text-xs text-muted">
                {a.id} · floor {a.floor} HBAR
                {a.lastTopUp && ` · topped up ${new Date(a.lastTopUp).toLocaleString("en-IN")}`}
              </span>
            </span>
            <span className={`flex-none text-right ${tone(a.status)}`}>
              {a.balance === null ? "unknown" : `${a.balance.toFixed(1)} HBAR`}
              <span className="block text-xs">
                {a.status === "ok" ? "OK" : a.status === "low" ? "LOW" : ""}
              </span>
            </span>
          </li>
        ))}
        {data.eth && (
          <li className="flex items-center gap-4 bg-white px-5 py-3 text-sm">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold">Uniswap Swap (Sepolia ETH)</span>
              <span className="truncate text-xs text-muted">
                {data.eth.address} · floor {data.eth.floor} ETH
              </span>
            </span>
            <span className={`flex-none text-right ${tone(data.eth.status)}`}>
              {data.eth.balance === null ? "unknown" : `${data.eth.balance.toFixed(4)} ETH`}
              <span className="block text-xs">
                {data.eth.status === "ok" ? "OK" : data.eth.status === "low" ? "LOW" : ""}
              </span>
            </span>
          </li>
        )}
      </ul>
    </>
  );
}
