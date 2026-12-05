"use client";

import { type StandingOrderCard as CardData, standingAnswerText } from "@app/shared";
import { useCallback, useEffect, useState } from "react";
import { ApiError, hashscanTx } from "@/lib/api";
import {
  getStanding,
  isLive,
  resumeStanding,
  type StandingOrderView,
  standingSpend,
  standingStatus,
  standingTerms,
  stopStanding,
} from "@/lib/standing";
import { GaugeIcon } from "../icons";
import type { CardCtx } from "./Cards";

const POLL_MS = 20_000;
const btn =
  "press flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold disabled:opacity-50";

/**
 * A standing order: which agent, how often, what a run costs, the most it can spend and until
 * when. Proposed, it waits for Start (sent as your next message; nothing runs before it). Then it
 * shows its live state (runs, spent, the last value, the next check) with Stop, which is immediate.
 */
export function StandingOrderCard({ card, ctx }: { card: CardData; ctx: CardCtx }) {
  const [view, setView] = useState<StandingOrderView | null>(null);
  const [sent, setSent] = useState<boolean | null>(null); // Start / Not now tapped here
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getStanding(card.id)
        .then(setView)
        .catch(() => {}),
    [card.id],
  );
  const status = view?.status; // unknown until it's read
  // Read it now, and again while it may still change by itself (and the tab is visible).
  useEffect(() => {
    void load();
    if (status && !isLive(status)) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load, status]);
  // After Start, the first run happens within the reply: read it once that's likely done.
  useEffect(() => {
    if (sent === null) return;
    const t = setTimeout(() => void load(), 4000);
    return () => clearTimeout(t);
  }, [sent, load]);

  const answer = (start: boolean) => {
    if (!ctx.onStanding) return;
    setSent(start);
    ctx.onStanding(standingAnswerText(card.title, start), { id: card.id, start });
  };
  const act = async (fn: (id: string) => Promise<StandingOrderView>) => {
    setBusy(true);
    setError(null);
    try {
      setView(await fn(card.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const waiting = status === "proposed" && sent === null && !!ctx.onStanding;

  return (
    <section
      aria-label={`Standing order: ${card.title}`}
      className="flex flex-col gap-3 rounded-2xl border border-warm-line bg-warm p-4 sm:p-[18px]"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-[30px] flex-none items-center justify-center rounded-full border border-warm-line bg-saffron-soft text-saffron-ink"
        >
          <GaugeIcon size={16} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[15px] font-bold [overflow-wrap:anywhere]">{card.title}</span>
          <span className="text-xs text-[#5C3A00]">Standing order</span>
        </span>
      </div>
      <p className="text-sm leading-relaxed text-[#5C3A00]">
        Asks <strong>{card.agentName}</strong> {card.schedule}. {card.condition}
      </p>
      <p className="text-[13px] leading-relaxed text-[#5C3A00]">
        <span className="font-mono">{standingTerms(card)}</span> Each run is a paid lookup on
        Hedera, within these limits.
      </p>
      {view && view.status !== "proposed" && (
        <div role="status" className="flex flex-col gap-1 rounded-xl bg-white px-3 py-2.5 text-sm">
          <span className="font-semibold">{standingStatus(view)}</span>
          {view.why && <span className="text-ink-3">{view.why}</span>}
          <span className="text-xs text-muted">{standingSpend(view)}</span>
          {view.lastValue && (
            <span className="text-xs text-muted [overflow-wrap:anywhere]">
              Last: {view.lastValue}
              {view.lastPayTx && (
                <>
                  {" · "}
                  <a
                    href={hashscanTx(view.lastPayTx)}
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
        </div>
      )}
      {waiting ? (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-[#5C3A00]">Nothing runs until you tap Start.</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={ctx.busy}
              onClick={() => answer(true)}
              className={`${btn} bg-teal text-white`}
            >
              Start
            </button>
            <button
              type="button"
              disabled={ctx.busy}
              onClick={() => answer(false)}
              className={`${btn} border border-line-2 bg-white`}
            >
              Not now
            </button>
          </div>
        </div>
      ) : status === "proposed" ? (
        <p role="status" className="text-sm text-muted">
          {sent === true ? "Starting…" : sent === false ? "Not started." : "Waiting for Start."}
        </p>
      ) : null}
      {(status === "active" || status === "paused") && (
        <div className="flex flex-wrap gap-2">
          {view?.canResume && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void act(resumeStanding)}
              className={`${btn} bg-teal text-white`}
            >
              Resume
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void act(stopStanding)}
            className={`${btn} border border-line-2 bg-white !text-bad`}
          >
            Stop
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
