"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { hashscanTx } from "@/lib/api";
import { friendly } from "@/lib/errors";
import {
  listStanding,
  resumeStanding,
  type StandingOrderView,
  standingSpend,
  standingStatus,
  stopStanding,
} from "@/lib/standing";
import { SectionRetry } from "../LoadError";

const btn =
  "press flex min-h-11 items-center rounded-lg px-2.5 text-[13px] font-semibold text-teal disabled:opacity-50 md:min-h-9";

/** Standing orders: paid checks on a schedule, what each has spent and found, with Stop. */
export function StandingOrders() {
  const [orders, setOrders] = useState<StandingOrderView[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      listStanding()
        .then((o) => {
          setOrders(o);
          setError(null);
        })
        .catch((err) => setError(friendly(err, "Couldn't load your standing orders."))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!orders && error)
    return <SectionRetry label="Standing orders" error={error} onRetry={load} />;
  if (!orders) return null;

  const act = async (id: string, fn: (id: string) => Promise<StandingOrderView>) => {
    setBusy(id);
    setError(null);
    try {
      await fn(id);
      await load();
    } catch (err) {
      setError(friendly(err, "That didn't work. Try again."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      id="standing-orders"
      aria-label="Standing orders"
      className="flex scroll-mt-20 flex-col gap-3 rounded-2xl border border-line p-4 text-sm sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">Standing orders</h2>
        <p className="leading-relaxed text-ink-3">
          Agents it pays on a schedule to check something for you, each within the budget you
          approved. Ask in a chat to add one.
        </p>
      </div>
      {orders.length === 0 ? (
        <p className="text-ink-3">
          None yet. Try “tell me when ETH drops below 3,000 USDC, check every 10 minutes”.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {orders.map((o) => (
            <li key={o.id} className="flex flex-col gap-1 py-3">
              <span className="text-[15px] leading-snug font-semibold [overflow-wrap:anywhere]">
                {o.title}
              </span>
              <span className="text-ink-3 [overflow-wrap:anywhere]">
                {o.agentName}, {o.schedule}. {o.condition}
              </span>
              <span className="text-xs text-muted">
                {standingStatus(o)} · {standingSpend(o)}
              </span>
              {o.why && <span className="text-xs text-ink-3">{o.why}</span>}
              {o.lastValue && (
                <span className="text-xs text-muted [overflow-wrap:anywhere]">
                  Last: {o.lastValue}
                  {o.lastPayTx && (
                    <>
                      {" · "}
                      <a
                        href={hashscanTx(o.lastPayTx)}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-teal underline-offset-2 hover:underline"
                      >
                        payment on Hedera
                      </a>
                    </>
                  )}
                </span>
              )}
              <span className="-ml-2.5 flex flex-wrap">
                <Link href={`/chat/${o.chatId}`} className={btn}>
                  Open chat
                </Link>
                {o.canResume && (
                  <button
                    type="button"
                    disabled={busy === o.id}
                    onClick={() => void act(o.id, resumeStanding)}
                    className={btn}
                  >
                    Resume
                  </button>
                )}
                {(o.status === "active" || o.status === "paused") && (
                  <button
                    type="button"
                    disabled={busy === o.id}
                    onClick={() => void act(o.id, stopStanding)}
                    className={`${btn} !text-bad`}
                  >
                    Stop
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-bad">{error}</p>}
    </section>
  );
}
