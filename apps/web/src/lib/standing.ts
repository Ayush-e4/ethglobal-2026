import type { StandingOrderView, StandingStatus } from "@app/shared";
import { api, usdc } from "./api";

export type { StandingOrderView };

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

const WORDS: Record<StandingStatus, string> = {
  proposed: "Waiting for you to tap Start",
  active: "Running",
  paused: "Paused",
  done: "Done",
  stopped: "Stopped",
  declined: "Not started",
};

/** It may still change by itself (a run, a pause): worth reading again while it's on screen. */
export const isLive = (s: StandingStatus) => s === "proposed" || s === "active" || s === "paused";

/** One line on where it stands: "Running · next check Mon 7 Dec, 9:10 am". */
export function standingStatus(o: Pick<StandingOrderView, "status" | "nextRunAt">): string {
  const next = o.status === "active" && o.nextRunAt ? ` · next check ${when(o.nextRunAt)}` : "";
  return `${WORDS[o.status]}${next}`;
}

/** What it has spent so far against its ceiling: "3 runs · 0.006 of 0.02 test USDC". */
export function standingSpend(
  o: Pick<StandingOrderView, "runs" | "spentUnits" | "budgetUnits">,
): string {
  return `${o.runs} run${o.runs === 1 ? "" : "s"} · ${usdc(o.spentUnits)} of ${usdc(o.budgetUnits)} test USDC`;
}

/** The terms in one sentence: "0.002 test USDC a run, at most 10 runs (0.02 in all), until …". */
export function standingTerms(o: {
  feeUnits: string;
  maxRuns: number;
  budgetUnits: string;
  endsAt: string;
}): string {
  return `${usdc(o.feeUnits)} test USDC a run, at most ${o.maxRuns} runs (${usdc(o.budgetUnits)} test USDC in all), until ${when(o.endsAt)}.`;
}

export const getStanding = (id: string) => api<StandingOrderView>(`/standing-orders/${id}`);
export const listStanding = () =>
  api<{ orders: StandingOrderView[] }>("/standing-orders").then((r) => r.orders);
export const stopStanding = (id: string) =>
  api<StandingOrderView>(`/standing-orders/${id}/stop`, { method: "POST" });
export const resumeStanding = (id: string) =>
  api<StandingOrderView>(`/standing-orders/${id}/resume`, { method: "POST" });
