import { type Card, formatUsdc } from "@app/shared";
import type { StandingOrder } from "../../db/schema";
import { deliver } from "../loops/followups";
import { conditionShort, showNumber } from "./condition";
import { WHY } from "./store";
import { type StandingDeps, type TickOutcome, tick } from "./tick";

export const hashscanTx = (tx: string) => `https://hashscan.io/testnet/transaction/${tx}`;
export const testUsdc = (units: bigint | string) => `${formatUsdc(BigInt(units))} test USDC`;
const runsText = (o: StandingOrder) =>
  `${o.runs} run${o.runs === 1 ? "" : "s"}, ${testUsdc(o.spentUnits)} in all`;

/** What a paid run that met its condition says: the value, the condition, and the payment. */
export function firedText(o: StandingOrder, out: Extract<TickOutcome, { kind: "paid" }>): string {
  const c = o.condition;
  const head =
    c.kind === "always"
      ? `${o.title}: ${out.text}.`
      : c.kind === "crosses"
        ? `${o.title}: ${out.text}, it crossed ${showNumber(c.threshold ?? 0)}${out.prev === null ? "" : ` (it was ${showNumber(out.prev)})`}.`
        : `${o.title}: ${out.text}, ${conditionShort(c)}.`;
  const paid = `${out.card.agentName} checked it for ${testUsdc(out.card.feeUnits)}: ${hashscanTx(out.card.payTx)}`;
  const end =
    out.ended === "condition"
      ? `That was the alert you asked for, so the standing order has stopped (${runsText(o)}).`
      : out.ended
        ? `That was its last run. ${WHY[out.ended] ?? ""} (${runsText(o)}).`
        : "";
  return [head, paid, end].filter(Boolean).join("\n\n");
}

/** The message a run leaves in the chat, if any (a run that meets no condition stays quiet). */
export function notice(o: StandingOrder, out: TickOutcome): { text: string; cards: Card[] } | null {
  switch (out.kind) {
    case "paid":
      if (out.fired) return { text: firedText(o, out), cards: [out.card] };
      if (out.ended)
        return {
          text: `${o.title} has ended. ${WHY[out.ended] ?? ""} ${runsText(o)}. Last: ${out.text}.`,
          cards: [out.card],
        };
      if (out.paused)
        return {
          text: `I paused ${o.title}: its last answers had no number I could read${o.condition.field ? ` for "${o.condition.field}"` : ""}. Nothing more is paid until you resume it.`,
          cards: [out.card],
        };
      return null;
    case "ended":
      return { text: `${o.title} has ended. ${WHY[out.why] ?? ""} ${runsText(o)}.`, cards: [] };
    case "needs_limit":
      return {
        text: `To keep ${o.title} going, approve a limit with Face ID: up to ${testUsdc(out.card.budgetUnits)}, at most ${testUsdc(out.card.capUnits)} a run, only to ${o.agentName}, for ${out.card.hours} hours. It carries on as soon as you do.`,
        cards: [out.card],
      };
    case "failed":
      if (!out.paused) return null;
      return {
        text: out.feeUp
          ? `I paused ${o.title}: ${o.agentName}'s fee went up since you approved it, so nothing more is paid. Ask me for a new standing order if you still want it.`
          : `I paused ${o.title} after ${o.failures + 1} failed checks in a row (the last: ${out.message}). Nothing was charged for them. You can resume it from its card or in Settings.`,
        cards: [],
      };
    case "skipped":
      return out.why === "ceiling" && o.why !== "ceiling"
        ? {
            text: `${o.title} skipped a run: today's spending cap for standing orders is used up. It carries on tomorrow.`,
            cards: [],
          }
        : null;
  }
}

/** The `standing.tick` job: one run, then its message (marked proactive, and to Telegram). */
export async function runStandingTick(
  d: StandingDeps,
  orderId: string,
  at: string,
): Promise<TickOutcome["kind"]> {
  const { order, out } = await tick(d, orderId, at);
  const said = order ? notice(order, out) : null;
  if (order && said) await deliver(d, order.userId, order.chatId, said.text, undefined, said.cards);
  return out.kind;
}
