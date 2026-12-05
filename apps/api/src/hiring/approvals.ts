import { approveStepMessage } from "@app/shared";
import { eq } from "drizzle-orm";
import type { LocalAccount } from "viem";
import { z } from "zod";
import type { Db } from "../db/client";
import { type Hire, hires } from "../db/schema";
import { browseJobs, Steps } from "./browse-job";
import { HireError } from "./errors";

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
 * from the agent's job (`GET <jobUrl>/steps`, through browse-job.ts, which keeps a look for a
 * moment), and sends the user's answer back the way a cancelled booking is: signed with the
 * concierge's key (the AI key on the user's limit), which the agent checks against what Hedera
 * records for the escrow, so only the buyer can answer, and a "yes" can't be replayed as a "no".
 * `jobs` is the reader it shares with the chat's screenshots (browse-shots.ts).
 */
export function browseApprovals(d: {
  db: Db;
  concierge: LocalAccount;
  fetchImpl?: typeof fetch;
  now?: () => number;
}) {
  const jobs = browseJobs(d);
  const look = async (hire: Hire): Promise<Approval[]> =>
    approvalsFromSteps(hire, await jobs.steps(hire));

  return {
    jobs,
    /** Every question the chat's browsing hires have asked, newest last. */
    async forChat(chatId: string): Promise<Approval[]> {
      const mine = await jobs.hiresWhere(eq(hires.chatId, chatId));
      return (await Promise.all(mine.map(look)))
        .flat()
        .sort((a, b) => a.askedAt.localeCompare(b.askedAt));
    },

    /** One hire's questions; empty for any agent that isn't a browsing one. */
    async forHire(hireId: string): Promise<Approval[]> {
      const hire = await jobs.ofHire(hireId);
      return hire ? look(hire) : [];
    },

    /** The user's answer, signed and sent to the agent. */
    async answer(chatId: string, hireId: string, approvalId: string, approve: boolean) {
      const hire = await jobs.ofHire(hireId, chatId);
      if (!hire?.escrowId || !hire.jobUrl) throw new HireError("No such job.");
      // Look fresh: it may have been answered or lapsed a second ago.
      const asked = approvalsFromSteps(hire, await jobs.steps(hire, true)).find(
        (a) => a.id === approvalId,
      );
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
      const res = await jobs
        .fetcherFor(hire)(`${hire.jobUrl}/approvals/${approvalId}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ approve, signature }),
          signal: AbortSignal.timeout(15_000),
        })
        .catch(() => null);
      if (res?.status === 409) throw new HireError("That question isn't waiting any more.");
      if (!res?.ok)
        throw new HireError(
          `${hire.agentName} didn't take the answer (${res ? `HTTP ${res.status}` : "unreachable"}). Try again.`,
        );
      jobs.forget(hire.id);
      return { ...asked, status: approve ? ("approved" as const) : ("declined" as const) };
    },

    /** The screenshot the agent took when it asked, passed through (the agent's address stays private). */
    async shot(chatId: string, hireId: string, approvalId: string) {
      const hire = await jobs.ofHire(hireId, chatId);
      const log = hire ? await jobs.steps(hire) : null;
      const seq = log?.events.find(
        (e) => e.type === "approval_request" && e.id === approvalId && typeof e.shot === "string",
      )?.seq;
      if (!hire || !seq) return null;
      const got = await jobs.shot(hire, seq);
      return "image" in got ? got.image : null;
    },
  };
}

export type BrowseApprovals = ReturnType<typeof browseApprovals>;

/** What the chat says once the user has answered, so the assistant knows too. */
export const answeredNote = (a: Pick<Approval, "agentName" | "what" | "site">, approve: boolean) =>
  approve
    ? `You approved ${a.agentName}: ${a.what}. It goes ahead.`
    : `You declined ${a.agentName}: ${a.what}. It won't do it, and will hand the task back.`;
