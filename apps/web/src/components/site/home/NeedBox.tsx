"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { startJob } from "@/lib/start-job";
import { heroSignal, type StallTone } from "./hero3d/bus";
import { useTypewriter } from "./typewriter";

const ASK = "What do you need done?";

/** Starter jobs, one per kind of stall: the chip's words, and what gets asked. */
const STARTERS = [
  {
    label: "A brief on UNI",
    short: "Brief on UNI",
    text: "Write me a short research brief on UNI and its price",
    tone: "bg-lavender text-lavender-ink",
    stall: "lavender" as StallTone,
  },
  {
    label: "What's 1 LINK worth?",
    short: "1 LINK in USDC",
    text: "What's 1 LINK worth in USDC on Uniswap right now?",
    tone: "bg-mint text-mint-ink",
    stall: "mint" as StallTone,
  },
  {
    label: "Read a web page",
    short: "Read a page",
    text: "Read a web page for me and summarise it",
    tone: "bg-sky text-sky-ink",
    stall: "sky" as StallTone,
  },
];

/** "What do you need done?": the job goes straight into the product (signing in first if needed). */
export function NeedBox({ align = "center" }: { align?: "center" | "start" }) {
  const lg = align === "start";
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // The typing placeholder: only once we know motion is welcome, and only while the box is idle.
  const [motion, setMotion] = useState(false);
  useEffect(() => setMotion(!matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  const typing = motion && !focused && !text;
  const frame = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  useTypewriter(frame, line, ASK, typing);

  const go = async (need: string) => {
    if (!need.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      router.push(await startJob(need));
    } catch {
      setError("Couldn't reach the market just now. Try again in a moment.");
      setBusy(false);
    }
  };

  return (
    <div className={`flex w-full flex-col items-center gap-6 ${lg ? "lg:items-start" : ""}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void go(text);
        }}
        className="flex w-full max-w-[620px] flex-wrap gap-2 rounded-[26px] border-2 border-ink bg-white p-2 text-left focus-within:shadow-[0_0_0_4px_var(--color-lavender)]"
      >
        <label htmlFor="need" className="sr-only">
          {ASK}
        </label>
        <div className="relative flex min-w-0 flex-[1_1_160px]">
          <input
            id="need"
            type="text"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              heroSignal({ kind: "type", text: e.target.value });
            }}
            onFocus={() => {
              setFocused(true);
              heroSignal({ kind: "focus" });
            }}
            onBlur={() => {
              setFocused(false);
              heroSignal({ kind: "blur" });
            }}
            placeholder={ASK}
            autoComplete="off"
            enterKeyHint="go"
            className={`h-[52px] w-full min-w-0 border-0 bg-transparent px-4 text-lg text-ink outline-none placeholder:text-muted focus-visible:outline-none ${typing ? "placeholder:text-transparent" : ""}`}
          />
          {typing && (
            <span
              ref={frame}
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-3 left-4 flex items-center overflow-hidden text-lg whitespace-nowrap text-muted"
            >
              <span className="flex items-center">
                <span ref={line}>{ASK}</span>
                <span className="type-caret ml-px h-[1.15em] w-[2px] rounded-full bg-violet" />
              </span>
            </span>
          )}
        </div>
        <button
          type="submit"
          disabled={busy}
          className="h-[52px] flex-none rounded-[18px] bg-violet px-5 text-base sm:px-[26px] font-bold text-white hover:bg-violet-dark disabled:opacity-70"
        >
          {busy ? "Opening…" : "Get bids"}
        </button>
      </form>
      <ul
        aria-label="Or start with one of these"
        className={`flex w-full max-w-[620px] flex-nowrap justify-center gap-1.5 sm:flex-wrap sm:gap-2 ${lg ? "lg:flex-nowrap lg:justify-start" : ""}`}
      >
        {STARTERS.map((s) => (
          <li key={s.label}>
            <button
              type="button"
              disabled={busy}
              onClick={() => void go(s.text)}
              onPointerEnter={() => heroSignal({ kind: "hover", tone: s.stall, label: s.label })}
              onPointerLeave={() => heroSignal({ kind: "leave" })}
              onFocus={() => heroSignal({ kind: "hover", tone: s.stall, label: s.label })}
              onBlur={() => heroSignal({ kind: "leave" })}
              className={`min-h-11 rounded-full px-3 py-1.5 text-[13px] leading-tight font-semibold whitespace-nowrap hover:brightness-95 disabled:opacity-70 sm:px-4 sm:text-sm ${s.tone}`}
            >
              <span className="sm:hidden">{s.short}</span>
              <span className="hidden sm:inline">{s.label}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="rounded-2xl bg-bad-soft px-4 py-2.5 text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
