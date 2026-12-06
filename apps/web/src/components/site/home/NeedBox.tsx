"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { startJob } from "@/lib/start-job";
import { heroSignal, type StallTone } from "./hero3d/bus";

/** Starter jobs, one per kind of stall: the chip's words, and what gets asked. */
const STARTERS = [
  {
    label: "A brief on UNI",
    text: "Write me a short research brief on UNI and its price",
    tone: "bg-lavender text-lavender-ink",
    stall: "lavender" as StallTone,
  },
  {
    label: "What's 1 LINK worth?",
    text: "What's 1 LINK worth in USDC on Uniswap right now?",
    tone: "bg-mint text-mint-ink",
    stall: "mint" as StallTone,
  },
  {
    label: "Read a web page",
    text: "Read a web page for me and summarise it",
    tone: "bg-sky text-sky-ink",
    stall: "sky" as StallTone,
  },
  {
    label: "Swap ETH for USDC",
    text: "Swap a little ETH for USDC on Uniswap (testnet)",
    tone: "bg-butter text-butter-ink",
    stall: "butter" as StallTone,
  },
];

/** "What do you need done?": the job goes straight into the product (signing in first if needed). */
export function NeedBox({ align = "center" }: { align?: "center" | "start" }) {
  const lg = align === "start";
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          What do you need done?
        </label>
        <input
          id="need"
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            heroSignal({ kind: "type", text: e.target.value });
          }}
          onFocus={() => heroSignal({ kind: "focus" })}
          onBlur={() => heroSignal({ kind: "blur" })}
          placeholder="What do you need done?"
          autoComplete="off"
          enterKeyHint="go"
          className="h-[52px] min-w-0 flex-[1_1_220px] border-0 bg-transparent px-4 text-lg text-ink outline-none placeholder:text-muted focus-visible:outline-none"
        />
        <button
          type="submit"
          disabled={busy}
          className="h-[52px] flex-[1_0_auto] rounded-[18px] bg-violet px-[26px] text-base font-bold text-white hover:bg-violet-dark disabled:opacity-70 sm:flex-none"
        >
          {busy ? "Opening…" : "Get bids"}
        </button>
      </form>
      <ul
        aria-label="Or start with one of these"
        className={`grid w-full max-w-[620px] grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-center ${lg ? "lg:justify-start" : ""}`}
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
              className={`min-h-11 w-full rounded-full px-4 py-1.5 text-sm leading-tight font-semibold hover:brightness-95 disabled:opacity-70 sm:w-auto ${s.tone}`}
            >
              {s.label}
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
