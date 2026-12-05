import type { Answer } from "@app/shared";
import type { StandingCondition } from "../../db/schema";

/**
 * Standing orders' conditions are deterministic: a number read from the agent's answer, compared
 * with a threshold. No model call per run.
 */

/** "3,412.50" → 3412.5; the first number in the text ("1.2e-7" too). */
export function firstNumber(text: string): number | null {
  const m = /-?\d[\d,]*(?:\.\d+)?(?:e[-+]?\d+)?/i.exec(text);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/**
 * The line a condition reads (by label, any case; the first line if no field is named) and its
 * number. In "1 ETH = 3,412.50 USDC" the number is what follows "=": what one is worth.
 */
export function readValue(
  answer: Pick<Answer, "lines" | "title">,
  field: string | null,
): { value: number | null; text: string } {
  const want = field?.trim().toLowerCase();
  const label = (l: { label: string }) => l.label.trim().toLowerCase();
  // The exact label, else one that contains it ("Price" reads "TWAP price": agents name the same
  // number differently). A field no line matches reads nothing, rather than the wrong number.
  const line = want
    ? (answer.lines.find((l) => label(l) === want) ??
      answer.lines.find((l) => label(l).includes(want) || want.includes(label(l))))
    : answer.lines[0];
  if (!line) return { value: null, text: answer.title };
  const right = line.value.includes("=") ? line.value.slice(line.value.lastIndexOf("=") + 1) : "";
  return { value: firstNumber(right) ?? firstNumber(line.value), text: line.value };
}

export const numeric = (c: StandingCondition) => c.kind !== "always";

/**
 * Whether this run tells the person, and whether the order then stops (below and above are
 * one-time alerts; crosses tells each time the number crosses; always is a digest).
 */
export function evaluate(
  c: StandingCondition,
  value: number | null,
  prev: number | null,
): { fire: boolean; once: boolean } {
  if (c.kind === "always") return { fire: true, once: false };
  const t = c.threshold;
  if (value === null || t === null) return { fire: false, once: false };
  if (c.kind === "below") return { fire: value < t, once: true };
  if (c.kind === "above") return { fire: value > t, once: true };
  const crossed = prev !== null && ((prev < t && value >= t) || (prev > t && value <= t));
  return { fire: crossed, once: false };
}

export const showNumber = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });

/** "below 3,000", "above 3,000", "crossing 3,000", or "" for a digest. */
export function conditionShort(c: StandingCondition): string {
  const t = c.threshold === null ? "" : showNumber(c.threshold);
  return { always: "", below: `below ${t}`, above: `above ${t}`, crosses: `crossing ${t}` }[c.kind];
}

/** The condition in plain words, for the card. */
export function conditionText(c: StandingCondition): string {
  const what = c.field ? `${c.field}` : "the number";
  if (c.kind === "always") return "Reports every run.";
  if (c.kind === "crosses")
    return `Tells you each time ${what} crosses ${showNumber(c.threshold ?? 0)}.`;
  return `Tells you once when ${what} is ${conditionShort(c)}, then stops.`;
}
