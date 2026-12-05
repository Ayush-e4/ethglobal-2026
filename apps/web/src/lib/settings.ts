import type { MemoryMode, ProactiveLevel } from "./brain";

export const MEMORY_MODES: { value: MemoryMode; label: string; hint: string }[] = [
  { value: "on", label: "On", hint: "It remembers what you tell it, and uses it in chats." },
  { value: "paused", label: "Paused", hint: "Nothing new is saved. What it knows is still used." },
  { value: "off", label: "Off", hint: "Nothing is saved, and chats don't use what was." },
];

export const FOLLOW_UPS: { value: ProactiveLevel; label: string; hint: string }[] = [
  {
    value: "off",
    label: "Off",
    hint: "It only speaks when you do. Reminders you ask for still arrive.",
  },
  { value: "low", label: "Low", hint: "Only when something you asked for is due or has changed." },
  {
    value: "normal",
    label: "Normal",
    hint: "Also a gentle check-in on things you left open, at most twice a day.",
  },
];

/** "22:00" → true. The server stores quiet hours as HH:MM in the person's timezone. */
export const isClock = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** Both ends set and valid, or both empty (no quiet hours). */
export function quietProblem(start: string, end: string): string | null {
  if (!start && !end) return null;
  if (!isClock(start) || !isClock(end)) return "Set both a start and an end time.";
  return null;
}

/** When something was learned: "today", "yesterday", "3 days ago", else the date. */
export function whenLearned(iso: string, now = Date.now()): string {
  const days = Math.floor((now - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** How it learned a note, in plain words. */
export const SOURCE_WORDS = {
  explicit: "You asked it to remember",
  inferred: "It picked this up from a chat",
  user_edit: "You edited this",
} as const;
