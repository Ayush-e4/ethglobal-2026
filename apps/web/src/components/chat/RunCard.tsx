"use client";

import { useState } from "react";
import type { RunRef, RunStatus } from "@/lib/api";
import { isFinished } from "@/lib/runs";
import { useRun } from "@/lib/useRun";
import { CheckIcon } from "../icons";
import { Markdown } from "./Markdown";

const WORDS: Record<RunStatus, string> = {
  queued: "Waiting to start",
  running: "Working on it",
  awaiting_approval: "Needs your OK",
  succeeded: "Done",
  failed: "Couldn't finish",
  cancelled: "Cancelled",
};

/**
 * A background task, live: its title, the steps as they happen, and the result when it's done.
 * The task keeps going if you leave; the answer is also posted in the chat.
 */
export function RunCard({ run }: { run: RunRef }) {
  const s = useRun(run);
  const [open, setOpen] = useState(true);
  const done = isFinished(s.status);
  const last = s.steps.at(-1);
  const tone =
    s.status === "succeeded"
      ? "bg-mint text-mint-ink"
      : s.status === "failed"
        ? "bg-bad-soft text-bad"
        : "bg-butter text-butter-ink";

  return (
    <section
      aria-label={`Task: ${run.title}`}
      className="flex flex-col gap-3 rounded-[28px] bg-side p-4 sm:p-5"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={`flex size-10 flex-none items-center justify-center rounded-[14px] ${tone}`}
        >
          {s.status === "succeeded" ? (
            <CheckIcon size={16} />
          ) : (
            <span className={`size-2.5 rounded-full bg-current ${done ? "" : "animate-pulse"}`} />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-display truncate text-lg font-bold">{run.title}</span>
          <span role="status" className="text-[13px] text-ink-3">
            {WORDS[s.status]}
            {!done && last ? `: ${last.label}` : ""}
          </span>
        </span>
        {s.steps.length > 0 && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="press flex min-h-11 flex-none items-center rounded-[14px] bg-white px-3 text-[13px] font-bold text-violet"
          >
            {open ? "Hide steps" : `Steps (${s.steps.length})`}
          </button>
        )}
      </div>
      {open && s.steps.length > 0 && (
        <ol className="flex list-decimal flex-col gap-1.5 rounded-[18px] bg-white py-3 pr-4 pl-8 text-[13px] text-ink-3">
          {s.steps.map((st) => (
            <li key={st.seq}>{st.label}</li>
          ))}
        </ol>
      )}
      {s.result && (
        <div className="rounded-[22px] bg-white p-4">
          <Markdown text={s.result} />
        </div>
      )}
      {s.error && (
        <p role="alert" className="rounded-[18px] bg-bad-soft px-4 py-3 text-sm text-bad">
          {s.error}
        </p>
      )}
    </section>
  );
}
