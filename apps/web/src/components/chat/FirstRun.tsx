"use client";

import { useEffect, useRef, useState } from "react";
import { useEnter } from "@/lib/native/motion";
import { useSession } from "@/lib/session";
import { HOW_PAYING, howKey, isFirstRun, STARTERS } from "@/lib/starters";
import { CloseIcon } from "../icons";

/**
 * First run, under the composer: what this is in a line, four jobs that use real market agents
 * (tap one and it's sent), and how paying works in three steps (dismissible, remembered).
 */
export function FirstRun({ onPick, busy }: { onPick: (text: string) => void; busy: boolean }) {
  const { me, chats } = useSession();
  const [hidden, setHidden] = useState(true);
  const grid = useRef<HTMLUListElement>(null);
  useEnter(grid, [me?.id], { once: "first-run" });
  useEffect(() => {
    if (!me) return;
    try {
      setHidden(localStorage.getItem(howKey(me.id)) === "1");
    } catch {
      setHidden(false);
    }
  }, [me]);
  if (!isFirstRun(me, chats.length)) return null;
  const hide = () => {
    try {
      if (me) localStorage.setItem(howKey(me.id), "1");
    } catch {}
    setHidden(true);
  };

  return (
    <section aria-label="Start with a job from the market" className="flex flex-col gap-4">
      <ul ref={grid} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {STARTERS.map((s) => (
          <li key={s.id} data-enter>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(s.text)}
              className="press flex min-h-11 w-full flex-col items-start gap-1 rounded-2xl border border-line bg-white p-3.5 text-left hover:border-teal disabled:opacity-60"
            >
              <span className="text-[15px] leading-snug font-semibold">{s.text}</span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                <span className="rounded-full bg-teal-soft px-2 py-px font-semibold text-teal">
                  {s.agent}
                </span>
                {s.hint}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!hidden && (
        <section
          aria-label="How paying works"
          className="flex flex-col gap-2.5 rounded-2xl border border-warm-line bg-warm p-3.5"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[13px] font-bold">How paying works</h2>
            <button
              type="button"
              aria-label="Dismiss how paying works"
              onClick={hide}
              className="-my-2 -mr-2 flex size-11 items-center justify-center rounded-xl text-ink-3 hover:text-ink"
            >
              <CloseIcon size={16} />
            </button>
          </div>
          <ol className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {HOW_PAYING.map((h, i) => (
              <li key={h.title} className="flex items-start gap-2.5 text-[13px] leading-snug">
                <span
                  aria-hidden
                  className="flex size-6 flex-none items-center justify-center rounded-full bg-saffron-soft font-mono text-xs font-bold text-saffron-ink"
                >
                  {i + 1}
                </span>
                <span>
                  <span className="block font-semibold">{h.title}</span>
                  <span className="text-ink-3">{h.line}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  );
}
