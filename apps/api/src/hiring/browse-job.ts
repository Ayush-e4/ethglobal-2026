import { and, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { type Hire, hires, marketAgents, quotes } from "../db/schema";
import { agentFetcher } from "../net/agent-fetch";
import { jobAuth } from "./job-token";

/** The skill of the agent that browses websites for you (apps/agents/src/browser). */
export const BROWSE_SKILL = "browse";

export const MAX_SHOT_BYTES = 4_000_000;

/** What a screenshot must be: a JPEG or a PNG by its first bytes. */
export function imageType(b: Uint8Array): "jpeg" | "png" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  return null;
}

/** A Browse job's log, as `GET <jobUrl>/steps` serves it (each event checked again where it's used). */
export const Steps = z.object({
  events: z.array(z.looseObject({ type: z.string(), seq: z.number(), at: z.number() })).max(2000),
  done: z.boolean().default(false),
  waiting: z.array(z.looseObject({ id: z.string() })).default([]),
});
export type StepLog = z.infer<typeof Steps>;
export type StepEvent = StepLog["events"][number];

/** A screenshot read from the agent: the picture, or why not. */
export type Shot =
  | { image: Buffer; type: "jpeg" | "png" }
  | { error: "gone" } // the agent no longer keeps it
  | { error: "unavailable" }; // unreachable, or what came back was not a picture

/** The headers a screenshot goes out with: never sniffed as anything else, kept by the browser only. */
export const shotHeaders = (type: "jpeg" | "png") => ({
  "content-type": `image/${type}`,
  "x-content-type-options": "nosniff",
  "cache-control": "private, max-age=300",
});

/**
 * Reads a Browse hire's job at its agent, with the job's read token (job-token.ts), only at the
 * origin of the agent's listed endpoint, through agentFetch: its step log (a look is kept 1.5 s,
 * so the chat's approvals, its screenshots, the live view and Telegram together don't make the
 * agent answer several times a second) and a step's screenshot (size capped, JPEG or PNG only).
 */
export function browseJobs(d: { db: Db; fetchImpl?: typeof fetch; now?: () => number }) {
  const endpoints = new Map<string, string>();
  const now = d.now ?? Date.now;
  const seen = new Map<string, { at: number; log: StepLog }>();
  const fetcherFor = (hire: Hire, maxBytes?: number): typeof fetch =>
    d.fetchImpl ?? agentFetcher({}, endpoints.get(hire.id) ?? hire.jobUrl ?? undefined, maxBytes);

  /** Hires of the browsing agent that are at work (or were): the only ones read here. */
  async function hiresWhere(where: SQL): Promise<Hire[]> {
    const rows = await d.db
      .select({ hire: hires, endpoint: quotes.endpoint })
      .from(hires)
      .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
      .innerJoin(marketAgents, eq(marketAgents.address, quotes.agentAddress))
      .where(
        and(
          where,
          eq(marketAgents.skill, BROWSE_SKILL),
          inArray(hires.status, ["held", "delivered", "released", "refunded", "disputed"]),
        ),
      );
    for (const r of rows) endpoints.set(r.hire.id, r.endpoint);
    return rows.map((r) => r.hire);
  }

  return {
    fetcherFor,
    hiresWhere,
    /** One Browse hire, if it's in that chat (any chat when none is given). */
    async ofHire(hireId: string, chatId?: string): Promise<Hire | null> {
      const hire = (await hiresWhere(eq(hires.id, hireId)))[0] ?? null;
      return hire && (!chatId || hire.chatId === chatId) ? hire : null;
    },

    /** The job's steps. An agent that can't be reached for a moment: what we last saw stands. */
    async steps(hire: Hire, fresh = false): Promise<StepLog | null> {
      if (!hire.jobUrl) return null;
      const have = seen.get(hire.id);
      if (have && !fresh && now() - have.at < 1500) return have.log;
      const res = await fetcherFor(hire)(`${hire.jobUrl}/steps`, {
        headers: jobAuth(hire),
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      const log = res?.ok ? Steps.safeParse(await res.json().catch(() => null)).data : undefined;
      if (!log) return have?.log ?? null;
      seen.set(hire.id, { at: now(), log });
      if (seen.size > 500) seen.delete(seen.keys().next().value as string);
      return log;
    },

    /** Forget the last look, so the next one asks the agent (after an answer, say). */
    forget: (hireId: string) => void seen.delete(hireId),

    /** Step `seq`'s screenshot. Only a real picture is passed on: nothing else reaches the user. */
    async shot(hire: Hire, seq: number): Promise<Shot> {
      if (!hire.jobUrl || !Number.isInteger(seq) || seq < 1) return { error: "gone" };
      const res = await fetcherFor(hire, MAX_SHOT_BYTES)(`${hire.jobUrl}/steps/${seq}/shot`, {
        headers: jobAuth(hire),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (res?.status === 404 || res?.status === 410) return { error: "gone" };
      if (!res?.ok) return { error: "unavailable" };
      const image = Buffer.from(await res.arrayBuffer().catch(() => new ArrayBuffer(0)));
      const type = imageType(image);
      return type && image.length <= MAX_SHOT_BYTES ? { image, type } : { error: "unavailable" };
    },
  };
}

export type BrowseJobs = ReturnType<typeof browseJobs>;
