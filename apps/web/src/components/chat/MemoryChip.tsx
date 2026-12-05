"use client";

import Link from "next/link";
import { useState } from "react";
import { ApiError, api, type MemoryEvent } from "@/lib/api";

/** "Memory updated: …": what the reply saved or forgot, with a way to take it back. */
export function MemoryChip({ event }: { event: MemoryEvent }) {
  const [state, setState] = useState<"shown" | "busy" | "undone">("shown");
  const [error, setError] = useState<string | null>(null);
  const forgot = event.op === "delete";
  // A save is undone by deleting it, a forget by restoring it. A change to an older note has no undo here.
  const canUndo = event.op === "add" || forgot;
  const label = forgot ? "Forgot" : "Memory updated";

  const undo = async () => {
    setState("busy");
    setError(null);
    try {
      if (forgot) await api(`/memories/${event.id}/restore`, { method: "POST" });
      else await api(`/memories/${event.id}`, { method: "DELETE" });
      setState("undone");
    } catch (err) {
      // Already gone (or already back) counts as undone.
      if (err instanceof ApiError && err.status === 404) return setState("undone");
      setState("shown");
      setError("Couldn't undo it. You can change it in Settings.");
    }
  };

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[18px] bg-sky px-4 py-2 text-[13px]"
    >
      <span className="min-w-0 flex-1 leading-snug text-sky-ink">
        <span className="font-semibold text-ink">
          {state === "undone" ? (forgot ? "Remembered again" : "Undone") : label}:
        </span>{" "}
        <span className={state === "undone" && !forgot ? "line-through" : ""}>{event.content}</span>
      </span>
      {canUndo && state !== "undone" && (
        <button
          type="button"
          onClick={() => void undo()}
          disabled={state === "busy"}
          className="press flex min-h-11 items-center rounded-[12px] px-2 font-bold text-sky-ink underline-offset-2 hover:underline disabled:opacity-60 md:min-h-9"
        >
          Undo
        </button>
      )}
      <Link
        href="/settings#memory"
        className="flex min-h-11 items-center text-sky-ink underline underline-offset-2 md:min-h-9"
      >
        Memory
      </Link>
      {error && <span className="w-full text-bad">{error}</span>}
    </div>
  );
}
