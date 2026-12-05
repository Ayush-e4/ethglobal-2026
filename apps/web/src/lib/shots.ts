import type { Card } from "@app/shared";

/**
 * What a browsing agent saw, in the chat: the screenshots card on its delivered message, and the
 * newest screenshot on the hire card while it works. Every picture is this app's own owner-only
 * proxy (`/api/chats/:id/hires/:hireId/shots/:n`), which reads it from the agent with the job's
 * token; once the agent no longer keeps one, the proxy says 410 and the card says so.
 */
export type ScreenshotsCard = Extract<Card, { type: "screenshots" }>;
export type ShotItem = ScreenshotsCard["items"][number];

const OWN_SHOT = /^\/api\/chats\/[0-9a-f-]{36}\/hires\/[0-9a-f-]{36}\/shots\/\d{1,6}$/;

/** One short line to show (the server already keeps secrets out of it). */
export function captionText(s: unknown, max = 80): string {
  const line = typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** A screenshot worth drawing: this app's own proxy only, a real step, a caption to read. */
export function toShot(v: unknown): ShotItem | null {
  if (!v || typeof v !== "object") return null;
  const { n, url, caption, at } = v as Record<string, unknown>;
  if (typeof url !== "string" || !OWN_SHOT.test(url)) return null;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return null;
  return { n, url, caption: captionText(caption), at: typeof at === "string" ? at : "" };
}

/** The card's screenshots, in step order, at most four, each one checked. */
export function shotsOf(items: readonly unknown[]): ShotItem[] {
  const seen = new Set<number>();
  return items
    .map(toShot)
    .filter((s): s is ShotItem => !!s && !seen.has(s.n) && !!seen.add(s.n))
    .sort((a, b) => a.n - b.n)
    .slice(0, 4);
}

/** Alt text: what the agent was doing on that screen, from the caption. */
export const altOf = (s: Pick<ShotItem, "n" | "caption">, agentName: string) =>
  s.caption ? `${agentName}'s screen: ${s.caption}` : `${agentName}'s screen at step ${s.n}`;

/** "Step 4 · 14:03" (the time in the viewer's zone, when the server said it). */
export function stepLabel(s: Pick<ShotItem, "n" | "at">, timeZone?: string): string {
  const d = new Date(s.at);
  if (!s.at || Number.isNaN(d.getTime())) return `Step ${s.n}`;
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  return `Step ${s.n} · ${time}`;
}

// ── The live thumbnail ──────────────────────────────────────────────────────────────────────

/** One request every 3 s per open job, at most: either the newest step, or its picture. */
export const LIVE_EVERY_MS = 3000;

export interface Live {
  shown: ShotItem | null; // on screen now
  next: ShotItem | null; // a newer one heard of, loaded on the next tick
  over: boolean; // the job is done (or isn't a browsing one): stop asking
}
export const LIVE_START: Live = { shown: null, next: null, over: false };

/** What this tick does: load the newer picture, ask for the newest step, or stop. */
export const liveTick = (s: Live): "load" | "poll" | "stop" =>
  s.next ? "load" : s.over ? "stop" : "poll";

/**
 * The newest step's answer: `GET /chats/:id/hires/:hireId/shots` → `{latest, done}`, "missing"
 * (404/401: not a browsing job, or not ours), or null (a blip: try again next tick).
 */
export function liveHeard(s: Live, r: unknown): Live {
  if (r === "missing") return { ...s, over: true };
  if (!r || typeof r !== "object") return s;
  const { latest, done } = r as { latest?: unknown; done?: unknown };
  const item = toShot(latest);
  const newer = item && item.n > Math.max(s.shown?.n ?? 0, s.next?.n ?? 0) ? item : null;
  return { ...s, next: newer ?? s.next, over: done === true };
}

/** After loading the picture: shown if it loaded, skipped if it didn't (swept, say). */
export const liveLoaded = (s: Live, ok: boolean): Live =>
  ok ? { ...s, shown: s.next, next: null } : { ...s, next: null };
