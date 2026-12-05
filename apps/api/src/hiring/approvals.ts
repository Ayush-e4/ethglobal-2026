import { approveStepMessage } from "@app/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { LocalAccount } from "viem";
import { z } from "zod";
import type { Db } from "../db/client";
import { type Hire, hires, marketAgents, quotes } from "../db/schema";
import { agentFetcher } from "../net/agent-fetch";
import { HireError } from "./errors";
import { jobAuth } from "./job-token";

/** The skill of the agent that browses websites for you (apps/agents/src/browser). */
export const BROWSE_SKILL = "browse";

export type ApprovalStatus = "pending" | "approved" | "declined" | "expired";

/** One question a browsing agent asked before an irreversible step, as the app shows it. */
export interface Approval {
  id: string;
  hireId: string;
  chatId: string;
  agentName: string;
  /** What it wants to do ("Press "Send" on https://..."): the agent's words, short, never trusted. */
  what: string;
  /** The page it is on, and its site. */
  url: string | null;
  site: string | null;
  status: ApprovalStatus;
  askedAt: string;
  /** When no answer counts as no. */
  expiresAt: string | null;
  /** A screenshot of the page was kept (see `shot`). */
  hasShot: boolean;
}

const MAX_SHOT_BYTES = 4_000_000;
/** What a screenshot must be: a JPEG or a PNG by its first bytes. */
export function imageType(b: Uint8Array): "jpeg" | "png" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  return null;
}

const Steps = z.object({
  events: z.array(z.looseObject({ type: z.string(), seq: z.number(), at: z.number() })).max(2000),
  done: z.boolean().default(false),
  waiting: z.array(z.looseObject({ id: z.string() })).default([]),
});
const Asked = z.object({
  id: z.string().regex(/^[0-9a-f]{12}$/),
  seq: z.number(),
  at: z.number(),
  what: z.string(),
  url: z.string().optional(),
  expiresAt: z.number().optional(),
  shot: z.string().optional(),
});
const Decided = z.object({ id: z.string(), decision: z.string() });

/** A web address's host, only for http(s): what the agent says is only ever shown as text. */
function siteOf(url: string | undefined) {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? u.hostname : null;
  } catch {
    return null;
  }
}

/** What the agent's job log says was asked, and how each question ended. */
export function approvalsFromSteps(hire: Hire, raw: unknown): Approval[] {
  const steps = Steps.safeParse(raw);
  if (!steps.success) return [];
  const waiting = new Set(steps.data.waiting.map((w) => w.id));
  const decided = new Map<string, ApprovalStatus>();
  for (const e of steps.data.events) {
    const d = e.type === "approval" ? Decided.safeParse(e) : null;
    if (d?.success && ["approved", "declined", "expired"].includes(d.data.decision))
      decided.set(d.data.id, d.data.decision as ApprovalStatus);
  }
  const out: Approval[] = [];
  for (const e of steps.data.events) {
    const a = e.type === "approval_request" ? Asked.safeParse(e) : null;
    if (!a?.success) continue;
    out.push({
      id: a.data.id,
      hireId: hire.id,
      chatId: hire.chatId,
      agentName: hire.agentName,
      what: a.data.what.replace(/\s+/g, " ").trim().slice(0, 200),
      url: siteOf(a.data.url) ? (a.data.url?.slice(0, 300) ?? null) : null,
      site: siteOf(a.data.url),
      // Not answered and not waiting any more (the agent restarted, or the job ended): no.
      status: decided.get(a.data.id) ?? (waiting.has(a.data.id) ? "pending" : "expired"),
      askedAt: new Date(a.data.at).toISOString(),
      expiresAt: a.data.expiresAt ? new Date(a.data.expiresAt).toISOString() : null,
      hasShot: typeof a.data.shot === "string",
    });
  }
  return out;
}

/**
 * A browsing agent asks before it submits a form or sends a message. This reads those questions
 * from the agent's job (`GET <jobUrl>/steps`), and sends the user's answer back the way a
 * cancelled booking is: signed with the concierge's key (the AI key on the user's limit), which
 * the agent checks against what Hedera records for the escrow, so only the buyer can answer, and
 * a "yes" can't be replayed as a "no". Looks are kept for a moment, so the chat, the live view
 * and Telegram polling together don't make the agent answer three times a second.
 */
export function browseApprovals(d: {
  db: Db;
  concierge: LocalAccount;
  fetchImpl?: typeof fetch;
  now?: () => number;
}) {
  // Each hire's job is read only at the origin of the agent's listed endpoint.
  const endpoints = new Map<string, string>();
  const getFor = (hire: Hire): typeof fetch =>
    d.fetchImpl ?? agentFetcher({}, endpoints.get(hire.id) ?? hire.jobUrl ?? undefined);
  const now = d.now ?? Date.now;
  const seen = new Map<string, { at: number; list: Approval[] }>();

  async function look(hire: Hire): Promise<Approval[]> {
    if (!hire.jobUrl) return [];
    const have = seen.get(hire.id);
    if (have && now() - have.at < 1500) return have.list;
    const res = await getFor(hire)(`${hire.jobUrl}/steps`, {
      headers: jobAuth(hire),
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    // An agent that can't be reached for a moment: what we last saw stands.
    const list = res?.ok ? approvalsFromSteps(hire, await res.json().catch(() => null)) : null;
    if (!list) return have?.list ?? [];
    seen.set(hire.id, { at: now(), list });
    if (seen.size > 500) seen.delete(seen.keys().next().value as string);
    return list;
  }

  /** The chat's hires of the browsing agent that are still at work (or just were). */
  async function browseHires(where: ReturnType<typeof eq>): Promise<Hire[]> {
    const rows = await d.db
      .select({ hire: hires, endpoint: quotes.endpoint })
      .from(hires)
      .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
      .innerJoin(marketAgents, eq(marketAgents.address, quotes.agentAddress))
      .where(
        and(
          where,
          eq(marketAgents.skill, BROWSE_SKILL),
          inArray(hires.status, ["held", "delivered", "released", "refunded"]),
        ),
      );
    for (const r of rows) endpoints.set(r.hire.id, r.endpoint);
    return rows.map((r) => r.hire);
  }

  async function ofHire(hireId: string): Promise<Hire | null> {
    return (await browseHires(eq(hires.id, hireId)))[0] ?? null;
  }

  return {
    /** Every question the chat's browsing hires have asked, newest last. */
    async forChat(chatId: string): Promise<Approval[]> {
      const mine = await browseHires(eq(hires.chatId, chatId));
      return (await Promise.all(mine.map(look)))
        .flat()
        .sort((a, b) => a.askedAt.localeCompare(b.askedAt));
    },

    /** One hire's questions; empty for any agent that isn't a browsing one. */
    async forHire(hireId: string): Promise<Approval[]> {
      const hire = await ofHire(hireId);
      return hire ? look(hire) : [];
    },

    /** The user's answer, signed and sent to the agent. */
    async answer(chatId: string, hireId: string, approvalId: string, approve: boolean) {
      const hire = await ofHire(hireId);
      if (!hire || hire.chatId !== chatId || !hire.escrowId || !hire.jobUrl)
        throw new HireError("No such job.");
      seen.delete(hire.id); // look fresh: it may have been answered or lapsed a second ago
      const asked = (await look(hire)).find((a) => a.id === approvalId);
      if (!asked) throw new HireError("That question isn't there any more.");
      if (asked.status !== "pending")
        throw new HireError(
          asked.status === "expired"
            ? "That question lapsed: nothing was sent."
            : "That question was already answered.",
        );
      const signature = await d.concierge.signMessage({
        message: approveStepMessage(hire.escrowId, approvalId, approve),
      });
      const res = await getFor(hire)(`${hire.jobUrl}/approvals/${approvalId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approve, signature }),
        signal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      if (res?.status === 409) throw new HireError("That question isn't waiting any more.");
      if (!res?.ok)
        throw new HireError(
          `${hire.agentName} didn't take the answer (${res ? `HTTP ${res.status}` : "unreachable"}). Try again.`,
        );
      seen.delete(hire.id);
      return { ...asked, status: approve ? ("approved" as const) : ("declined" as const) };
    },

    /** The screenshot the agent took when it asked, passed through (the agent's address stays private). */
    async shot(chatId: string, hireId: string, approvalId: string) {
      const hire = await ofHire(hireId);
      if (!hire || hire.chatId !== chatId || !hire.jobUrl) return null;
      const steps = await getFor(hire)(`${hire.jobUrl}/steps`, {
        headers: jobAuth(hire),
        signal: AbortSignal.timeout(5000),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      const seq = (Steps.safeParse(steps).data?.events ?? []).find(
        (e) => e.type === "approval_request" && e.id === approvalId && typeof e.shot === "string",
      )?.seq;
      if (!Number.isInteger(seq)) return null;
      const fetchShot =
        d.fetchImpl ?? agentFetcher({}, endpoints.get(hire.id) ?? hire.jobUrl, MAX_SHOT_BYTES);
      const res = await fetchShot(`${hire.jobUrl}/steps/${seq}/shot`, {
        headers: jobAuth(hire),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (!res?.ok) return null;
      const image = Buffer.from(await res.arrayBuffer());
      // Only a real picture is passed on: whatever else an address returns never reaches the user.
      return image.length <= MAX_SHOT_BYTES && imageType(image) ? image : null;
    },
  };
}

export type BrowseApprovals = ReturnType<typeof browseApprovals>;

/** What the chat says once the user has answered, so the assistant knows too. */
export const answeredNote = (a: Pick<Approval, "agentName" | "what" | "site">, approve: boolean) =>
  approve
    ? `You approved ${a.agentName}: ${a.what}. It goes ahead.`
    : `You declined ${a.agentName}: ${a.what}. It won't do it, and will hand the task back.`;
