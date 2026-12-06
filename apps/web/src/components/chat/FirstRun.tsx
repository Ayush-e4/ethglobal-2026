"use client";

import { useEffect, useRef, useState } from "react";
import { useEnter } from "@/lib/native/motion";
import { useSession } from "@/lib/session";
import { HOW_PAYING, howKey, isFirstRun, STARTERS } from "@/lib/starters";
import { CloseIcon } from "../icons";

/**
 * Under the composer: four jobs that use real market agents (tap one and it's sent) and, on a
 * first run, how paying works as one short strip (dismissible, remembered).
 */
export function Starters({ onPick, busy }: { onPick: (text: string) => void; busy: boolean }) {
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
  const first = isFirstRun(me, chats.length);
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
              <span className="text-[15px] leading-snug font-semibold text-ink">{s.text}</span>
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
      {first && !hidden && (
        <section
          aria-label="How paying works"
          className="flex items-start gap-3 rounded-[22px] bg-side py-2 pr-2 pl-4 sm:items-center"
        >
          <ol className="flex min-w-0 flex-1 flex-col gap-x-5 gap-y-1 py-1.5 text-sm text-ink-3 sm:flex-row sm:flex-wrap">
            {HOW_PAYING.map((h, i) => (
              <li key={h.title} className="flex items-baseline gap-2">
                <span className="font-display font-extrabold text-violet">{i + 1}</span>
                <span>
                  <span className="font-bold text-ink">{h.title}</span>
                  <span className="max-sm:hidden">. {h.line}</span>
                </span>
              </li>
            ))}
          </ol>
          <button
            type="button"
            aria-label="Dismiss how paying works"
            onClick={hide}
            className="flex size-11 flex-none items-center justify-center rounded-[14px] text-ink-3 hover:bg-white hover:text-ink"
          >
            <CloseIcon size={16} />
          </button>
        </section>
      )}
    </section>
  );
}

/** Each starter wears its stall's colour (the same colours as the market). */
function stall(agent: string) {
  if (/scout|quill|research/i.test(agent)) return { bg: "bg-lavender", ink: "text-lavender-ink" };
  if (/price|twap/i.test(agent)) return { bg: "bg-mint", ink: "text-mint-ink" };
  if (/browse/i.test(agent)) return { bg: "bg-sky", ink: "text-sky-ink" };
  if (/swap/i.test(agent)) return { bg: "bg-butter", ink: "text-butter-ink" };
  return { bg: "bg-peach", ink: "text-peach-ink" };
}
