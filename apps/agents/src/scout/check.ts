import type { Answer } from "@app/shared";

/**
 * Is a lookup's answer worth paying for? Not empty, and about what Scout asked: every symbol or
 * code in the request (a token, an IFSC code) appears in the answer. Returns why not, or null.
 * A wrong or empty answer is never released: Scout disputes it, or never releases it.
 */
export function answerProblem(asked: Record<string, unknown>, a: Answer): string | null {
  if (!a.title.trim() || a.lines.length === 0) return "the answer was empty";
  if (a.lines.some((l) => !l.value.trim())) return "a line of the answer was blank";
  const text = `${a.title} ${a.lines.map((l) => `${l.label} ${l.value}`).join(" ")}`;
  for (const v of Object.values(asked)) {
    if (typeof v !== "string") continue; // an amount is a number: nothing to find by name
    // A whole word ("UNI" is not "Uniswap"); a token may come back wrapped (ETH as WETH).
    const word = new RegExp(`\\b(W?${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\b`, "i");
    if (!word.test(text)) return `the answer doesn't mention ${v}`;
  }
  return null;
}
