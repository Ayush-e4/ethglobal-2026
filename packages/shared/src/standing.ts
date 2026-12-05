import { z } from "zod";

/**
 * Standing orders (docs/standing-orders.md): a lookup agent paid on a schedule, within a budget the
 * person approved, that tells them when something happens. What the chat shows when the assistant
 * proposes one, the answer the app sends back (Start / Not now), and what the API lists.
 */
const units = z.string().regex(/^\d+$/); // USDC base units (6 decimals)

/**
 * A proposed standing order, in plain words. Nothing runs until the person taps Start, which sends
 * a message carrying `standingOrder` (below). The card reads its live state by `id` afterwards.
 */
export const StandingOrderCardSchema = z.object({
  type: z.literal("standing_order"),
  id: z.string().uuid(),
  title: z.string().min(1).max(140),
  agentName: z.string().max(80),
  skill: z.string().max(64),
  schedule: z.string().max(120), // "every 10 minutes", "every day at 09:00 (Asia/Kolkata)"
  condition: z.string().max(200), // "Tells you once when Price is below 3,000, then stops."
  feeUnits: units, // what one run costs
  maxRuns: z.number().int().positive(),
  budgetUnits: units, // the most it can spend in all
  endsAt: z.string(), // ISO: it stops by then at the latest
});
export type StandingOrderCard = z.infer<typeof StandingOrderCardSchema>;

/** Start or Not now on a standing order card, sent with the message (`POST /chats/:id/messages`). */
export const StandingAnswerSchema = z.object({ id: z.string().uuid(), start: z.boolean() });
export type StandingAnswer = z.infer<typeof StandingAnswerSchema>;

/** The words saved as the person's message for an answer (the server sets them). */
export const standingAnswerText = (title: string, start: boolean) =>
  start ? `Start the standing order: ${title}.` : `Don't start it: ${title}.`;

export type StandingStatus = "proposed" | "active" | "paused" | "done" | "stopped" | "declined";

/** A standing order as `GET /standing-orders` and `GET /standing-orders/:id` show it. */
export interface StandingOrderView {
  id: string;
  chatId: string;
  title: string;
  agentName: string;
  skill: string;
  schedule: string;
  condition: string;
  status: StandingStatus;
  why: string | null; // why it paused or ended, in words
  canResume: boolean; // paused after failed runs: Resume runs it again
  feeUnits: string;
  maxRuns: number;
  budgetUnits: string;
  runs: number; // paid runs so far
  spentUnits: string;
  lastValue: string | null; // what the last run said, e.g. "1 ETH = 3,012.40 USDC"
  lastPayTx: string | null; // the last paid run's Hedera transaction
  lastRunAt: string | null;
  nextRunAt: string | null;
  endsAt: string;
  createdAt: string;
}
