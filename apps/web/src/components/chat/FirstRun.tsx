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
      <ul ref={grid} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {STARTERS.map((s) => (
          <li key={s.id} data-enter>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(s.text)}
              className={`press flex min-h-11 w-full flex-col items-start gap-2 rounded-[22px] border-2 border-transparent p-4 text-left hover:border-ink disabled:opacity-60 ${stall(s.agent).bg}`}
            >
              <span className="text-base leading-snug font-semibold text-ink">{s.text}</span>
              <span
                className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] ${stall(s.agent).ink}`}
              >
                <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-bold">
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
          className="flex flex-col gap-3 rounded-[28px] bg-side p-4 sm:p-5"
        >
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 className="text-lg font-bold">How paying works</h2>
            <button
              type="button"
              aria-label="Dismiss how paying works"
              onClick={hide}
              className="-my-2 -mr-2 flex size-11 items-center justify-center rounded-[14px] text-ink-3 hover:bg-white hover:text-ink"
            >
              <CloseIcon size={16} />
            </button>
          </div>
          <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {HOW_PAYING.map((h, i) => (
              <li
                key={h.title}
                className={`flex flex-col gap-1.5 rounded-[22px] p-4 text-sm leading-snug ${STEP_FILL[i % STEP_FILL.length]}`}
              >
                <span aria-hidden className="font-display text-3xl leading-none font-extrabold">
                  {i + 1}
                </span>
                <span className="font-display text-base font-bold">{h.title}</span>
                <span className="text-ink-3">{h.line}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  );
}

const STEP_FILL = ["bg-lavender", "bg-butter", "bg-mint"];

/** Each starter wears its stall's colour (the same colours as the market). */
function stall(agent: string) {
  if (/scout|quill|research/i.test(agent)) return { bg: "bg-lavender", ink: "text-lavender-ink" };
  if (/price|twap/i.test(agent)) return { bg: "bg-mint", ink: "text-mint-ink" };
  if (/browse/i.test(agent)) return { bg: "bg-sky", ink: "text-sky-ink" };
  if (/swap/i.test(agent)) return { bg: "bg-butter", ink: "text-butter-ink" };
  return { bg: "bg-peach", ink: "text-peach-ink" };
}
