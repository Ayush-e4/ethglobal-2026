import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { currentUser } from "../../auth/current";
import type { Db } from "../../db/client";
import { type UserSettings, userSettings } from "../../db/schema";
import { getSettings } from "../settings";

export const settingsView = (s: UserSettings) => ({
  memoryMode: s.memoryMode,
  proactiveLevel: s.proactiveLevel,
  quietStart: s.quietStart,
  quietEnd: s.quietEnd,
  timezone: s.timezone,
  customInstructions: s.customInstructions ?? "",
});

const hhmm = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
const zone = z
  .string()
  .max(64)
  .refine((z) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: z });
      return true;
    } catch {
      return false;
    }
  })
  .nullable();

const Settings = z.object({
  memoryMode: z.enum(["on", "paused", "off"]),
  proactiveLevel: z.enum(["off", "low", "normal"]),
  quietStart: hhmm,
  quietEnd: hhmm,
  timezone: zone,
  customInstructions: z.string().max(1500),
});

/** GET/PUT /settings: how the assistant remembers, how often it speaks first, and when not to. */
export function settingsRoutes(db: Db) {
  const app = new Hono();

  app.get("/settings", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    return c.json(settingsView(await getSettings(db, user.id)));
  });

  app.put("/settings", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const body = Settings.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    const values = {
      ...body.data,
      customInstructions: body.data.customInstructions.trim() || null,
      updatedAt: new Date(),
    };
    await db
      .insert(userSettings)
      .values({ userId: user.id, ...values })
      .onConflictDoUpdate({ target: userSettings.userId, set: values });
    const [saved] = await db.select().from(userSettings).where(eq(userSettings.userId, user.id));
    return c.json(settingsView(saved ?? (await getSettings(db, user.id))));
  });

  return app;
}
