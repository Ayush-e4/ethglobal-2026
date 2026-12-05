import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { type UserSettings, userSettings } from "../db/schema";

/** A person's settings, or the defaults if they never saved any (timezone stays null). */
export async function getSettings(db: Db, userId: string): Promise<UserSettings> {
  const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, userId));
  return (
    row ?? {
      userId,
      memoryMode: "on",
      proactiveLevel: "low",
      quietStart: null,
      quietEnd: null,
      timezone: null,
      customInstructions: null,
      maxNudgesPerDay: 2,
      updatedAt: new Date(0),
    }
  );
}

export const zoneOf = (s: UserSettings) => s.timezone ?? "UTC";
