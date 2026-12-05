import { api } from "./api";
import type { BrainSettings } from "./brain";

/** This device's timezone ("Asia/Kolkata"), or null when the browser won't say. */
export function detectTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** True when the saved timezone is missing or isn't the one the device reports. */
export const needsTimezone = (stored: string | null | undefined, detected: string | null) =>
  !!detected && stored !== detected;

/** Tells the API the device's timezone when it doesn't have it (or has another). Quiet on failure. */
export async function syncTimezone(): Promise<void> {
  const detected = detectTimezone();
  if (!detected) return;
  try {
    const s = await api<BrainSettings>("/settings");
    if (needsTimezone(s.timezone, detected))
      await api("/settings", { method: "PUT", body: { ...s, timezone: detected } });
  } catch {
    // Not now: it tries again the next time the app opens.
  }
}
