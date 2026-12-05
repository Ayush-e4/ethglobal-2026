/** "HH:MM" as minutes since midnight, or null if it isn't one. */
export function minutesOf(hhmm: string | null): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Minutes since local midnight in a timezone (an unknown zone counts as UTC). */
export function localMinutes(at: Date, timeZone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(at);
  } catch {
    return localMinutes(at, "UTC");
  }
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

/** Whether `at` falls in the person's quiet hours (the window may wrap past midnight). */
export function isQuiet(at: Date, tz: string, start: string | null, end: string | null): boolean {
  const s = minutesOf(start);
  const e = minutesOf(end);
  if (s === null || e === null || s === e) return false;
  const now = localMinutes(at, tz);
  return s < e ? now >= s && now < e : now >= s || now < e;
}

/** The first moment, in 15-minute steps, when quiet hours are over. */
export function quietEnds(at: Date, tz: string, start: string | null, end: string | null): Date {
  const t = new Date(at);
  for (let i = 0; i < 24 * 4 && isQuiet(t, tz, start, end); i++)
    t.setUTCMinutes(t.getUTCMinutes() + 15);
  return t;
}
