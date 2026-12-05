import type { LoopView } from "./brain";

const DAY = 86_400_000;

/** A day from now, as the time a snoozed item comes back. */
export const snoozeUntil = (now = Date.now()) => new Date(now + DAY).toISOString();

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** One line on what an item is waiting for: "Reminder · Mon, 8 Dec, 9:00 am", "Watching · next check …". */
export function loopWhen(l: LoopView): string {
  const kind = {
    reminder: "Reminder",
    watch: "Watching",
    commitment: "Follow-up",
    unfinished: "Left open",
  }[l.kind];
  const at =
    l.kind === "watch"
      ? l.nextCheckAt && `next check ${when(l.nextCheckAt)}`
      : l.dueAt && when(l.dueAt);
  const repeats = l.rrule ? " · repeats" : "";
  const snoozed = l.status === "snoozed" ? " · snoozed" : "";
  return [kind, at].filter(Boolean).join(" · ") + repeats + snoozed;
}
