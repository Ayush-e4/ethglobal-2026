"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, api, hashscanTx } from "@/lib/api";

interface Drop {
  id: string;
  title: string;
  detail: string;
  total: number;
  left: number;
  endsAt: string;
  mine: { status: "claimed" | "applied" | "paid" | "failed"; payTx: string | null } | null;
}

const MINE: Record<NonNullable<Drop["mine"]>["status"], string> = {
  claimed: "Claimed: your next booking's fee comes back once its agent is paid.",
  applied: "Being paid back for your latest booking…",
  paid: "Paid back to your wallet.",
  failed: "The payback didn't go through; we'll look at it.",
};

/**
 * Deal drops: a few of something good, one per Face ID account. Not shown in the app at the
 * moment (nothing renders it); kept so a drop can come back. At Mumbai a claim was one per
 * person, proven with World ID, which is gone.
 */
export function DealDrop() {
  const [drops, setDrops] = useState<Drop[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ drops: Drop[] }>("/deals")
        .then((r) => setDrops(r.drops))
        .catch(() => setDrops([])),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!drops?.length) return null;

  const claim = async (id: string) => {
    setNote(null);
    setBusy(id);
    try {
      await api(`/deals/${id}/claim`, { method: "POST" });
      await load();
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : "Couldn't claim it. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-label="Deal drops"
      className="flex flex-col gap-3 rounded-2xl border border-warm-line bg-warm p-4 text-sm"
    >
      {drops.map((d) => (
        <div key={d.id} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-semibold tracking-wide text-saffron-ink uppercase">
                Deal drop · one per account
              </span>
              <span className="text-[15px] font-bold">{d.title}</span>
            </span>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold">
              {d.left} of {d.total} left
            </span>
          </div>
          <span className="text-ink-3">{d.detail}</span>
          {d.mine ? (
            <span className="font-medium text-ok">
              {MINE[d.mine.status]}{" "}
              {d.mine.payTx && (
                <a
                  className="text-teal underline"
                  href={hashscanTx(d.mine.payTx)}
                  target="_blank"
                  rel="noreferrer"
                >
                  See it on HashScan
                </a>
              )}
            </span>
          ) : (
            <button
              type="button"
              disabled={d.left === 0 || busy !== null}
              onClick={() => void claim(d.id)}
              className="flex min-h-10 max-md:min-h-11 items-center self-start rounded-xl bg-ink px-4 font-semibold text-white disabled:opacity-50"
            >
              {d.left === 0 ? "All claimed" : busy === d.id ? "Claiming…" : "Claim it"}
            </button>
          )}
        </div>
      ))}
      {note && <span className="text-bad">{note}</span>}
    </section>
  );
}
