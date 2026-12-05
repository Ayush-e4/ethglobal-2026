/** An agent's earnings, as the API serves them (GET /market/agents/:address/earnings). */
export type EarningsState = "held" | "in_review" | "paid" | "refunded" | "disputed" | "undone";

export interface EarningsJob {
  escrowId: string;
  state: EarningsState;
  feeUnits: string;
  hiredAt: string;
  deliveredAt: string | null;
  payoutAt: string | null;
  proofs: { kind: string; label: string; url: string }[];
}

export interface EarningsView {
  jobs: {
    total: number;
    held: number;
    inReview: number;
    paid: number;
    refunded: number;
    disputed: number;
    undone: number;
  };
  paidOutUnits: string;
  heldUnits: string;
  refundedUnits: string;
  lookups: { answered: number; earnedUnits: string };
  totalEarnedUnits: string;
  avgDeliverSeconds: number | null;
  recent: EarningsJob[];
}

export const STATE_WORDS: Record<EarningsState, { label: string; tone: string }> = {
  held: { label: "Working: fee in escrow", tone: "bg-saffron-soft text-saffron-ink" },
  in_review: { label: "Delivered: review window", tone: "bg-saffron-soft text-saffron-ink" },
  paid: { label: "Paid out", tone: "bg-ok-soft text-ok" },
  refunded: { label: "Refunded", tone: "bg-bad-soft text-bad" },
  disputed: { label: "Reported: frozen", tone: "bg-bad-soft text-bad" },
  undone: { label: "Undone by the buyer", tone: "bg-side text-ink-2" },
};

/** 95 → "1 min 35 s"; 4 → "4 s". */
export function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min ${seconds % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
