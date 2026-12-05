"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownIcon, CheckIcon, CopyIcon } from "../icons";

/** "14:05", or "5 Dec, 14:05" when it wasn't today. */
export function shortTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}
const fullTime = (iso: string) => new Date(iso).toLocaleString();

/**
 * What the assistant is doing right now, with its specifics ("Searching the web · LINK price
 * today"): a live chip with a spinner. Keyed by its words where it's used, so a new status fades
 * in over the last.
 */
export function StatusChip({ label, detail }: { label: string; detail?: string }) {
  return (
    <p className="flex max-w-full min-w-0 items-center gap-2 self-start rounded-full bg-side py-1.5 pr-3.5 pl-2.5 text-sm text-ink-3 transition-opacity duration-200 starting:opacity-0">
      <span
        aria-hidden
        className="size-3.5 flex-none animate-spin rounded-full border-2 border-teal/25 border-t-teal motion-reduce:animate-none"
      />
      <span className="flex-none font-medium text-ink-2">{label}</span>
      {detail && (
        <>
          <span aria-hidden className="flex-none text-muted">
            ·
          </span>
          <span className="truncate">{detail}</span>
        </>
      )}
    </p>
  );
}

/**
 * Under a finished reply: copy it (a tick says it worked) and when it was written. On a mouse,
 * older replies show these on hover; the latest always does.
 */
export function ReplyActions({ text, at, always }: { text: string; at?: string; always: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // No clipboard (an old browser, a denied permission): nothing to tick.
    }
  };
  return (
    <div
      className={`-mt-2 -ml-2 flex items-center gap-1 text-xs text-muted transition-opacity duration-200 ${always ? "" : "md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"}`}
    >
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy reply"}
        title={copied ? "Copied" : "Copy"}
        className="press flex size-9 items-center justify-center rounded-lg hover:bg-side hover:text-ink-2 max-md:size-11"
      >
        {copied ? (
          <CheckIcon
            size={15}
            className="text-ok transition-transform duration-200 starting:scale-50"
          />
        ) : (
          <CopyIcon size={15} />
        )}
      </button>
      {at && (
        <time dateTime={at} title={fullTime(at)} className="max-md:hidden">
          {shortTime(at)}
        </time>
      )}
      <span role="status" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </div>
  );
}

/** Follow-ups the assistant suggests, under its last reply: a tap sends one. */
export function Suggestions({ items, onPick }: { items: string[]; onPick: (s: string) => void }) {
  return (
    <fieldset className="-mt-2 flex flex-wrap gap-2">
      <legend className="sr-only">Suggested replies</legend>
      {items.map((s, n) => (
        <button
          key={s}
          type="button"
          onClick={() => onPick(s)}
          style={{ transitionDelay: `${n * 50}ms` }}
          className="press min-h-11 max-w-full rounded-full border border-line-2 bg-white px-4 py-2 text-left text-sm text-ink-2 transition-[opacity,translate] duration-300 ease-out hover:border-teal hover:text-ink starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none md:min-h-9 md:py-1.5"
        >
          {s}
        </button>
      ))}
    </fieldset>
  );
}

/** Scrolled up while the conversation moves on: one tap back to the newest message. */
export function JumpToLatest({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press absolute -top-12 left-1/2 flex h-10 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-white/95 px-4 text-sm font-medium whitespace-nowrap text-ink-2 shadow-[0_6px_20px_rgba(24,32,38,0.10)] backdrop-blur transition-[opacity,translate] duration-200 hover:text-ink starting:translate-y-2 starting:opacity-0 max-md:h-11"
    >
      Jump to latest <ArrowDownIcon size={15} />
    </button>
  );
}
