"use client";

import { useState } from "react";
import { ApiError, api, type HireView } from "@/lib/api";

const REASONS = [
  ["not_found", "They can't find my job"],
  ["wrong_details", "Wrong details or result"],
  ["other", "Something else"],
] as const;

/**
 * Report a problem with a job, while its review window is open: the fee freezes on Hedera
 * (the agent isn't paid while it sorts it out), the report goes on the agent's public record, and
 * our agents settle it by cancelling the job and refunding the fee.
 */
export function ReportProblem({
  path,
  reviewUntil,
  onReported,
}: {
  path: string; // /chats/:id/hires/:hireId
  reviewUntil: string;
  onReported: (h: HireView) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const until = new Date(reviewUntil).toLocaleTimeString("en-IN", { timeStyle: "short" });

  const report = async (reason: string) => {
    setBusy(true);
    setError(null);
    try {
      onReported(await api<HireView>(`${path}/dispute`, { method: "POST", body: { reason } }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't report it. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`You can report a problem until ${until}`}
        className="flex min-h-11 items-center self-start px-1 text-[13px] font-semibold text-ink-3 underline underline-offset-2"
      >
        Something wrong?
      </button>
    );
  return (
    <div className="flex flex-col gap-2 rounded-[22px] bg-peach p-4 text-sm text-peach-ink">
      <span className="font-display text-base font-bold text-ink">What's wrong?</span>
      <span className="text-[13px]">
        The fee freezes on Hedera, so the agent isn't paid while it sorts this out. Your report goes
        on its public record.
      </span>
      <div className="flex flex-wrap gap-2">
        {REASONS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            disabled={busy}
            onClick={() => report(id)}
            className="min-h-11 rounded-[14px] border-2 border-transparent bg-white px-3.5 text-[13px] font-bold text-ink hover:border-peach-ink disabled:opacity-50"
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="min-h-11 px-2 text-[13px] font-semibold"
        >
          Cancel
        </button>
      </div>
      {error && <span className="text-xs text-bad">{error}</span>}
    </div>
  );
}
