"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";

interface RatingView {
  canRate: boolean;
  rating: { score: number; record: string | null } | null; // record: on HashScan, once it lands
}

/**
 * Rating the agent once the job is done: the person who paid for it, one rating per hire.
 * Saved at once, then put on the market's public record on Hedera (HCS), where anyone can read
 * it; the agent's ERC-8004 reputation gets it too. Rating again replaces it.
 */
export function RateAgent({ path, agentName }: { path: string; agentName: string }) {
  const [view, setView] = useState<RatingView | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number | null>(null); // lit at once, while it saves
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<RatingView>(path)
        .then(setView)
        .catch(() => {}),
    [path],
  );
  useEffect(() => {
    void load();
  }, [load]);

  // The public record lands a few seconds after the rating: look once more for its link.
  const pending = !!view?.rating && !view.rating.record;
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => void load(), 6000);
    return () => clearTimeout(t);
  }, [pending, load]);

  if (!view?.canRate) return null;

  const rate = async (score: number) => {
    setBusy(true);
    setPicked(score);
    setNote(null);
    try {
      const r = await api<{ rating: RatingView["rating"] }>(path, {
        method: "POST",
        body: { score },
      });
      setView({ ...view, rating: r.rating });
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : "Couldn't rate it. Try again.");
    } finally {
      setBusy(false);
      setPicked(null);
    }
  };

  const mine = view.rating;
  const lit = picked ?? mine?.score ?? 0;
  return (
    <div className="flex flex-col gap-2 rounded-[22px] bg-white p-4 text-sm">
      <span className="font-display text-base font-bold">
        {mine ? `You rated ${agentName} ${mine.score}/5` : `How did ${agentName} do?`}
      </span>
      <fieldset className="m-0 flex gap-1 border-0 p-0" aria-label={`Rate ${agentName}`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            disabled={busy}
            onClick={() => rate(n)}
            aria-label={`${n} star${n === 1 ? "" : "s"}`}
            className={`size-11 rounded-[14px] border-2 text-lg leading-none disabled:opacity-50 ${
              n <= lit
                ? "border-butter bg-butter text-butter-ink"
                : "border-line bg-white text-muted"
            }`}
          >
            ★
          </button>
        ))}
      </fieldset>
      <span className="text-xs text-muted">
        {busy && picked ? (
          "Saving your rating…"
        ) : mine?.record ? (
          <>
            On {agentName}&apos;s public record on Hedera ·{" "}
            <a
              className="font-bold text-violet underline"
              href={mine.record}
              target="_blank"
              rel="noreferrer"
            >
              see it on HashScan
            </a>
          </>
        ) : mine ? (
          "Saved. It goes on the agent's public record on Hedera in a moment."
        ) : (
          "You paid for this job, so your rating counts: one per job, on its public record."
        )}
      </span>
      {note && <span className="text-xs text-bad">{note}</span>}
    </div>
  );
}
