import type { Card } from "./sse";

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A lookup agent's paid answer: an `answer` card whose payment is on Hedera. */
export function findAnswer(cards: Card[]): Card | null {
  return cards.find((c) => c.type === "answer" && str(c.payTx) !== "") ?? null;
}

export interface QuoteChoice {
  key: string;
  title: string;
  feeUnits: string;
  reply: string;
}

/**
 * The offer to choose from a `quotes` card: the one for `agentName` when the title or reply
 * names it, else null. The web app sends the offer's `reply` as the user's next message.
 */
export function pickQuote(cards: Card[], agentName: string): QuoteChoice | null {
  const want = agentName.toLowerCase();
  for (const card of cards) {
    if (card.type !== "quotes" || !Array.isArray(card.quotes)) continue;
    for (const q of card.quotes as Record<string, unknown>[]) {
      const reply = str(q.reply);
      if (
        !reply ||
        !(reply.toLowerCase().includes(want) || str(q.title).toLowerCase().includes(want))
      )
        continue;
      return { key: str(q.key), title: str(q.title), feeUnits: str(q.feeUnits), reply };
    }
  }
  return null;
}

/** The first tap on an `options` card, for when the assistant asks which way to go. */
export function firstOption(cards: Card[]): string | null {
  for (const card of cards) {
    if (card.type !== "options" || !Array.isArray(card.options)) continue;
    const reply = str((card.options[0] as Record<string, unknown> | undefined)?.reply);
    if (reply) return reply;
  }
  return null;
}

/** A card the smoke test must stop on: it asks for a person (a Face ID limit, who it is for). */
export function needsPerson(cards: Card[]): string | null {
  const c = cards.find((x) => x.type === "limit" || x.type === "traveller");
  return c ? c.type : null;
}

export const hasHireCard = (cards: Card[]) => cards.some((c) => c.type === "hire");

/** USDC base units (6 decimals) as a short decimal, e.g. "20000" is "0.02". */
export function usdc(units: string | number | bigint): string {
  const n = BigInt(units);
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export type HireStatus =
  | "paying"
  | "held"
  | "cancelled"
  | "delivered"
  | "released"
  | "refunded"
  | "failed"
  | "disputed";

/** done: the agent delivered; open: still going; bad: it ended without a delivery. */
export function hireOutcome(status: string): "done" | "open" | "bad" {
  if (status === "delivered" || status === "released") return "done";
  if (["cancelled", "refunded", "failed", "disputed"].includes(status)) return "bad";
  return "open";
}
