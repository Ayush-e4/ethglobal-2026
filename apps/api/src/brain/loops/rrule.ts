/**
 * A small subset of iCalendar repeat rules: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with an optional
 * INTERVAL. Anything else is refused up front, so a reminder never repeats wrongly.
 */
export interface Rule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
}

export function parseRrule(text: string): Rule | null {
  const parts = Object.fromEntries(
    text
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((p) => p.split("=") as [string, string]),
  );
  const keys = Object.keys(parts).map((k) => k.toUpperCase());
  if (keys.some((k) => k !== "FREQ" && k !== "INTERVAL")) return null;
  const freq = String(parts.FREQ ?? parts.freq ?? "").toUpperCase();
  const interval = Number(parts.INTERVAL ?? parts.interval ?? 1);
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) return null;
  return { freq: freq as Rule["freq"], interval };
}

/** The first occurrence after `after`, stepping from `from` (same time of day, in UTC). */
export function nextOccurrence(rule: Rule, from: Date, after: Date): Date {
  const d = new Date(from);
  for (let i = 0; i < 5000 && d <= after; i++) {
    if (rule.freq === "DAILY") d.setUTCDate(d.getUTCDate() + rule.interval);
    else if (rule.freq === "WEEKLY") d.setUTCDate(d.getUTCDate() + 7 * rule.interval);
    else if (rule.freq === "MONTHLY") d.setUTCMonth(d.getUTCMonth() + rule.interval);
    else d.setUTCFullYear(d.getUTCFullYear() + rule.interval);
  }
  return d;
}
