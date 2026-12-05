import type { LiveEvent } from "@app/shared";
import { eq } from "drizzle-orm";
import { hires, quotes } from "../db/schema";
import type { Approval, BrowseApprovals } from "../hiring/approvals";
import { agentActors, agentNamed } from "./actors";
import type { LiveSource } from "./types";

const WORDS: Record<Approval["status"], { label: (n: string) => string; detail: string }> = {
  pending: {
    label: (n) => `${n} is waiting for your OK`,
    detail: "It stops before anything is sent. No answer in time counts as no.",
  },
  approved: { label: () => "You said yes", detail: "It went ahead." },
  declined: { label: () => "You said no", detail: "Nothing was sent. It handed the task back." },
  expired: {
    label: () => "No answer in time",
    detail: "Counted as no: nothing was sent.",
  },
};

/** A browsing agent's questions to the user, with the user's answer or the clock's. */
export const approvalEvents =
  (approvals: BrowseApprovals): LiveSource =>
  async ({ db, chatId }) => {
    const asked = await approvals.forChat(chatId);
    if (!asked.length) return [];
    const agents = await db
      .select({ hireId: hires.id, address: quotes.agentAddress })
      .from(hires)
      .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
      .where(eq(hires.chatId, chatId));
    const actors = await agentActors(
      db,
      agents.map((a) => a.address),
    );
    return asked.map((a): LiveEvent => {
      const w = WORDS[a.status];
      const address = agents.find((x) => x.hireId === a.hireId)?.address;
      const agent = agentNamed(actors, a.agentName, address);
      return {
        id: `approval:${a.hireId}:${a.id}`,
        at: a.askedAt,
        kind: "approval",
        state: a.status === "pending" ? "now" : a.status === "approved" ? "done" : "bad",
        actor: agent,
        label: w.label(agent.name),
        detail: `${a.what}. ${w.detail}`,
        ...(a.status === "pending" && a.expiresAt ? { endsAt: a.expiresAt } : {}),
        proofs: [],
      };
    });
  };
