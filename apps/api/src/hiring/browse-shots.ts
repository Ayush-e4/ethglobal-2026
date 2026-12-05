import { type Card, ScreenshotsCardSchema } from "@app/shared";
import type { Hire } from "../db/schema";
import type { BrowseJobs, Shot, StepEvent } from "./browse-job";

export type ScreenshotsCard = Extract<Card, { type: "screenshots" }>;
export type ShotItem = ScreenshotsCard["items"][number];

const MAX_CAPTION = 80;
const SECRET_FIELD =
  /pass(word|code|phrase)?|\bpin\b|otp|one[- ]time|\bcode\b|cvv|cvc|security|card|iban|account (number|no)|ssn|social security|secret|token|api key/i;

/**
 * A step's label as a caption: one line, short, and never a secret. The agent already keeps what
 * is typed into password, card and code fields out of its labels; this does it again for any
 * agent: text typed into a field whose name sounds secret, anything that looks like a card or
 * account number (9+ digits), and an address's query and fragment (they can carry what was typed).
 */
export function captionOf(label: string): string {
  let s = label
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  s = s.replace(/https?:\/\/[^\s"]+/gi, (u) => {
    try {
      const x = new URL(u);
      return `${x.host}${x.pathname === "/" ? "" : x.pathname}`;
    } catch {
      return u.split(/[?#]/)[0] ?? "";
    }
  });
  s = s.replace(/^Type "(.*)" into "(.*)"$/, (all, _typed: string, field: string) =>
    SECRET_FIELD.test(field) ? `Type into "${field}"` : all,
  );
  s = s.replace(/\d(?:[\s.-]?\d){8,}/g, "••••");
  return s.length > MAX_CAPTION ? `${s.slice(0, MAX_CAPTION - 1)}…` : s;
}

const PLAIN: Record<string, string> = {
  Finish: "Finished on this page",
  "Hand the task back": "Stopped here and handed it back",
};

/** What a screenshot is of, in a few words: the step's label, or the question it asked. */
function captionFor(e: StepEvent): string {
  if (e.type === "approval_request")
    return captionOf(`Asked you first: ${typeof e.what === "string" ? e.what : "a step"}`);
  const label = typeof e.label === "string" ? e.label : "A step";
  return captionOf(PLAIN[label] ?? label);
}

/** A step whose screenshot the agent still keeps (it says where; the address itself is never used). */
const hasShot = (e: StepEvent) =>
  typeof e.shot === "string" && (e.type === "step" || e.type === "approval_request");

/**
 * Which screenshots tell the story, at most `max`: the first page, the questions it asked you
 * (the latest ones), the last page it saw, then steps spread evenly between, in order.
 */
export function pickShots(events: StepEvent[], max = 4): StepEvent[] {
  const all = events.filter(hasShot).sort((a, b) => a.seq - b.seq);
  if (all.length <= max) return all;
  const first = all[0] as StepEvent;
  const last = all.at(-1) as StepEvent;
  const asks = all
    .filter((e) => e.type === "approval_request" && e !== first && e !== last)
    .slice(-(max - 2));
  const chosen = new Set([first, ...asks, last]);
  const rest = all.filter((e) => !chosen.has(e));
  const room = max - chosen.size;
  for (let k = 0; k < room; k++) {
    const e = rest[Math.round(((k + 1) * rest.length) / (room + 1)) - 1];
    if (e) chosen.add(e);
  }
  return [...chosen].sort((a, b) => a.seq - b.seq);
}

const iso = (ms: number) => {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
};

/** A screenshot as the app shows it: through the owner-only proxy, never the agent's address. */
const itemOf = (hire: Pick<Hire, "id" | "chatId">, e: StepEvent): ShotItem => ({
  n: e.seq,
  url: `/api/chats/${hire.chatId}/hires/${hire.id}/shots/${e.seq}`,
  caption: captionFor(e),
  at: iso(e.at),
});

/**
 * What a browsing agent saw, for the chat: the screenshots card its delivered (or handed back)
 * message carries, the newest screenshot while it works, and each picture, through the job's read
 * token (browse-job.ts). Screenshots are not sealed (docs/sealed-jobs.md): behind that token, over
 * TLS, and only for the chat's owner.
 */
export function browseShots(jobs: BrowseJobs) {
  return {
    /** The card for a finished Browse job's message; null for any other agent, or with no pictures left. */
    async cardFor(hire: Pick<Hire, "id">): Promise<ScreenshotsCard | null> {
      const mine = await jobs.ofHire(hire.id);
      const log = mine ? await jobs.steps(mine, true) : null;
      if (!mine || !log) return null;
      const items = pickShots(log.events).map((e) => itemOf(mine, e));
      const card = { type: "screenshots", hireId: mine.id, agentName: mine.agentName, items };
      return ScreenshotsCardSchema.safeParse(card).data ?? null;
    },

    /** The newest screenshot of a job at work; null when it isn't a Browse hire of this chat. */
    async latest(chatId: string, hireId: string) {
      const hire = await jobs.ofHire(hireId, chatId);
      if (!hire) return null;
      const log = await jobs.steps(hire);
      const last = log?.events.filter(hasShot).at(-1);
      return { latest: last ? itemOf(hire, last) : null, done: log?.done ?? false };
    },

    /** Step `n`'s screenshot of a Browse hire in this chat; null when there is no such hire. */
    async image(chatId: string, hireId: string, n: number): Promise<Shot | null> {
      const hire = await jobs.ofHire(hireId, chatId);
      return hire ? jobs.shot(hire, n) : null;
    },
  };
}

export type BrowseShots = ReturnType<typeof browseShots>;
