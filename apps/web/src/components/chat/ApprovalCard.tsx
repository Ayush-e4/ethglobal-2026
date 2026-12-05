"use client";

import { useEffect, useState } from "react";
import { ApiError, type ApprovalView, api } from "@/lib/api";
import { haptic } from "@/lib/native/haptics";

const left = (iso: string | null) =>
  iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)) : null;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * Questions a browsing agent asks the user, from a hire card: it stops before it submits a form
 * or sends a message and waits for a yes. Shows what it wants to do, on which site, the page as
 * the agent saw it, and Approve or Decline (the server signs the answer for you and sends it to
 * the agent). No answer in time counts as no, and nothing is sent. Polls only while the job is
 * running.
 */
export function ApprovalCard({
  chatId,
  hireId,
  active,
}: {
  chatId: string;
  hireId: string;
  active: boolean;
}) {
  const [asked, setAsked] = useState<ApprovalView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  const pending = asked.filter((a) => a.status === "pending");

  useEffect(() => {
    if (!active) return;
    let stop = false;
    const load = () =>
      api<{ approvals: ApprovalView[] }>(`/chats/${chatId}/approvals`)
        .then((r) => !stop && setAsked(r.approvals.filter((a) => a.hireId === hireId)))
        .catch(() => {}); // a blip: the next poll tries again
    void load();
    const poll = setInterval(() => !document.hidden && void load(), 2000);
    return () => {
      stop = true;
      clearInterval(poll);
    };
  }, [chatId, hireId, active]);

  useEffect(() => {
    if (!pending.length) return;
    const t = setInterval(() => tick((n) => n + 1), 1000); // the countdown
    return () => clearInterval(t);
  }, [pending.length]);

  const answer = async (a: ApprovalView, approve: boolean) => {
    setBusy(a.id);
    setError(null);
    try {
      const r = await api<{ approval: ApprovalView }>(
        `/chats/${chatId}/hires/${hireId}/approvals/${a.id}`,
        { method: "POST", body: { approve } },
      );
      setAsked((all) => all.map((x) => (x.id === a.id ? { ...x, status: r.approval.status } : x)));
      haptic("success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't send your answer. Try again.");
    } finally {
      setBusy(null);
    }
  };

  if (!asked.length) return null;
  const shown = [...pending, ...asked.filter((a) => a.status !== "pending").slice(-1)];
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      {shown.map((a) => {
        const secs = left(a.expiresAt);
        const open = a.status === "pending";
        return (
          <section
            key={a.id}
            aria-label={`${a.agentName} is waiting for your OK`}
            className={`flex flex-col gap-2.5 rounded-xl border p-3.5 ${
              open ? "border-saffron bg-saffron-soft" : "border-line bg-side"
            }`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-sm font-bold">
                {open
                  ? `${a.agentName} is waiting for your OK`
                  : {
                      approved: "You said yes: it went ahead",
                      declined: "You said no: nothing was sent",
                      expired: "No answer in time: nothing was sent",
                      pending: "",
                    }[a.status]}
              </span>
              {open && secs !== null && (
                <span className="font-mono text-xs font-semibold text-saffron-ink tabular-nums">
                  {clock(secs)} left, then it counts as no
                </span>
              )}
            </div>
            <p className="text-[13px] leading-snug break-words text-ink-2">
              {a.what}
              {a.site && (
                <>
                  {" "}
                  <span className="text-muted">on</span>{" "}
                  <span className="font-mono text-xs">{a.site}</span>
                </>
              )}
            </p>
            {open && a.hasShot && (
              // biome-ignore lint/performance/noImgElement: a short-lived screenshot from our own API
              <img
                src={`/api/chats/${chatId}/hires/${hireId}/approvals/${a.id}/shot`}
                alt={`The page on ${a.site ?? "the site"} as the agent saw it`}
                loading="lazy"
                className="max-h-56 w-full rounded-lg border border-line object-cover object-top"
              />
            )}
            {open && (
              <>
                <p className="text-xs text-ink-3">
                  It stops before anything is sent. Approve only if this is what you wanted.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy === a.id}
                    onClick={() => answer(a, true)}
                    className="min-h-11 rounded-xl bg-teal px-5 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {busy === a.id ? "Sending…" : "Approve"}
                  </button>
                  <button
                    type="button"
                    disabled={busy === a.id}
                    onClick={() => answer(a, false)}
                    className="min-h-11 rounded-xl border border-line-2 bg-white px-5 text-sm font-semibold text-bad disabled:opacity-50"
                  >
                    Decline
                  </button>
                </div>
              </>
            )}
          </section>
        );
      })}
      {error && <p className="text-xs text-bad">{error}</p>}
    </div>
  );
}
