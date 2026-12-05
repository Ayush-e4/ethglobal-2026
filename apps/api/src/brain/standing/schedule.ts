import { localMinutes, minutesOf } from "../loops/time";

/** When a standing order runs: every N minutes, or once a day at a local time. */
export interface Schedule {
  everyMinutes: number | null;
  dailyAt: string | null; // "HH:MM" in `timezone`
  timezone: string;
}

/** The next run after `after`. */
export function nextRun(s: Schedule, after: Date): Date {
  const daily = minutesOf(s.dailyAt);
  if (daily === null) return new Date(after.getTime() + (s.everyMinutes ?? 60) * 60_000);
  const start = new Date(after);
  start.setUTCSeconds(0, 0);
  const wait = (daily - localMinutes(start, s.timezone) + 1440) % 1440 || 1440;
  return new Date(start.getTime() + wait * 60_000);
}

/** "every 10 minutes", "every 3 hours", "every day at 09:00 (Asia/Kolkata)". */
export function scheduleText(s: Schedule): string {
  if (s.dailyAt) return `every day at ${s.dailyAt} (${s.timezone})`;
  const m = s.everyMinutes ?? 60;
  if (m % 1440 === 0) return m === 1440 ? "every day" : `every ${m / 1440} days`;
  if (m % 60 === 0) return m === 60 ? "every hour" : `every ${m / 60} hours`;
  return `every ${m} minutes`;
}

/** "Mon 7 Dec, 09:00" in the person's timezone. */
export function when(at: Date, timezone: string): string {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at);
  try {
    return fmt(timezone);
  } catch {
    return `${fmt("UTC")} UTC`;
  }
}
