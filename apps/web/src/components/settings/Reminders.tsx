"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type LoopAction, type LoopView } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { loopWhen, snoozeUntil } from "@/lib/loops";
import { SectionRetry } from "../LoadError";

const btn =
  "press flex min-h-11 items-center rounded-lg px-2.5 text-[13px] font-semibold text-teal disabled:opacity-50 md:min-h-9";

/** Reminders and watches: what it will bring up or keep checking, with Done, Snooze and Cancel. */
export function Reminders() {
  const [loops, setLoops] = useState<LoopView[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<{ loops: LoopView[] }>("/loops")
        .then((r) => {
          setLoops(r.loops.filter((l) => l.status === "open" || l.status === "snoozed"));
          setError(null);
        })
        .catch((err) => setError(friendly(err, "Couldn't load your reminders."))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!loops && error)
    return <SectionRetry label="Reminders and watches" error={error} onRetry={load} />;
  if (!loops) return null;

  const act = async (id: string, action: LoopAction) => {
    setBusy(id);
    setError(null);
    try {
      await api(`/loops/${id}`, {
        method: "PATCH",
        body: action === "snooze" ? { action, until: snoozeUntil() } : { action },
      });
      await load();
    } catch (err) {
      setError(friendly(err, "That didn't work. Try again."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      id="reminders"
      aria-label="Reminders and watches"
      className="flex scroll-mt-20 flex-col gap-3 rounded-2xl border border-line p-4 text-sm sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">Reminders & watches</h2>
        <p className="leading-relaxed text-ink-3">
          What you asked it to remind you of or keep an eye on. Ask in a chat to add one.
        </p>
      </div>
      {loops.length === 0 ? (
        <p className="text-ink-3">Nothing open. Try “remind me tomorrow at 9 to call the bank”.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {loops.map((l) => (
            <li key={l.id} className="flex flex-col gap-1 py-3">
              <span className="text-[15px] leading-snug font-semibold [overflow-wrap:anywhere]">
                {l.title}
              </span>
              {l.detail && <span className="text-ink-3 [overflow-wrap:anywhere]">{l.detail}</span>}
              <span className="text-xs text-muted">{loopWhen(l)}</span>
              <span className="-ml-2.5 flex flex-wrap">
                <button
                  type="button"
                  disabled={busy === l.id}
                  onClick={() => void act(l.id, "done")}
                  className={btn}
                >
                  Done
                </button>
                <button
                  type="button"
                  disabled={busy === l.id}
                  onClick={() => void act(l.id, "snooze")}
                  className={btn}
                >
                  Snooze a day
                </button>
                <button
                  type="button"
                  disabled={busy === l.id}
                  onClick={() => void act(l.id, "cancel")}
                  className={`${btn} !text-bad`}
                >
                  Cancel
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-bad">{error}</p>}
    </section>
  );
}
