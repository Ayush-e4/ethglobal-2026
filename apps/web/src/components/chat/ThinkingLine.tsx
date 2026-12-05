"use client";

import { useId, useState } from "react";
import { thinkingHeadline } from "@/lib/markdown";
import { ChevronIcon } from "../icons";
import { Markdown } from "./Markdown";

/** "Thinking" with a light passing over it (still, for anyone who prefers less motion). */
const SHIMMER =
  "bg-[linear-gradient(90deg,#5f5a78_0%,#5f5a78_35%,#1a1433_50%,#5f5a78_65%,#5f5a78_100%)] bg-[length:250%_100%] bg-clip-text text-transparent animate-[shimmer_1.8s_linear_infinite] motion-reduce:animate-none motion-reduce:bg-none motion-reduce:text-muted";

/**
 * The model's thinking, in one calm line. While it thinks: "Thinking" and the heading of what it
 * is thinking about now (each summary starts with a **heading**). Once the reply starts writing,
 * the line settles into "Thought for 4s". Either way, a tap opens the full text.
 */
export function ThinkingLine({ text, active, ms }: { text: string; active: boolean; ms?: number }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const headline = thinkingHeadline(text);
  const secs = ms ? Math.round(ms / 1000) : 0;
  const label = active ? "Thinking" : secs >= 1 ? `Thought for ${secs}s` : "Thought it through";
  return (
    <div className="-my-1 flex min-w-0 flex-col gap-2">
      <button
        key={active ? "thinking" : "thought"} // a fresh line fades in when it settles
        type="button"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-9 max-w-full min-w-0 items-center gap-2 self-start rounded-[12px] text-left text-sm text-muted transition-opacity duration-300 hover:text-ink-2 starting:opacity-0 max-md:min-h-11"
      >
        <span className={`flex-none font-medium ${active ? SHIMMER : ""}`}>{label}</span>
        {active && headline && <span className="min-w-0 truncate text-ink-3">{headline}</span>}
        <ChevronIcon
          size={14}
          className={`flex-none transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div
          id={panel}
          className="rounded-[18px] bg-side px-4 py-3 text-ink-3 transition-opacity duration-200 starting:opacity-0"
        >
          <Markdown text={text} streaming={active} className="text-[13.5px] leading-relaxed" />
        </div>
      )}
    </div>
  );
}
