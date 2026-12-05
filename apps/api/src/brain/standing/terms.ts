import { type Card, standingAnswerText } from "@app/shared";
import type { StandingOrder } from "../../db/schema";
import type { LimitTerms } from "../../hiring/limits";

/**
 * The on-chain limit (mandate) a passkey account approves for a standing order: exactly what is
 * left of its budget, its cost per run as the per-payment cap, until its end date (plus an hour,
 * as a limit about to expire isn't used), and only its one agent as payee.
 */
export function standingTerms(o: StandingOrder, now: Date): LimitTerms {
  const left = o.budgetUnits - o.spentUnits;
  return {
    budget: left > o.feeUnits ? left : o.feeUnits,
    cap: o.feeUnits,
    hours: Math.max(1, Math.ceil((o.endsAt.getTime() - now.getTime()) / 3_600_000) + 1),
  };
}

/** The limit card for a standing order: approving it with Face ID starts (or resumes) it. */
export function standingLimitCard(o: StandingOrder, now: Date): Extract<Card, { type: "limit" }> {
  const t = standingTerms(o, now);
  return {
    type: "limit",
    agentName: o.agentName,
    payee: o.agentAddress,
    budgetUnits: t.budget.toString(),
    capUnits: t.cap.toString(),
    hours: t.hours,
    reply: standingAnswerText(o.title, true),
    standingOrderId: o.id,
  };
}
