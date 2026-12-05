import type { LiveEvent, LiveProof } from "@app/shared";
import type { BooksLine } from "../books/reader";
import { type Net, txProofs } from "./links";

/**
 * Where a sub-hire's money is, from the lines Scout wrote about its escrow (`escrow` on each):
 * held when it paid, `delivered` when the agent marked the answer delivered, then `released`
 * (paid), or `disputed` and refunded (a `credit` line), or `reclaimed` when it never delivered.
 * A step is told by its line's id (`dec-<escrow>-<step>`); every step with a transaction gets a
 * HashScan link.
 */
const STEPS = ["delivered", "released", "paid", "disputed", "reclaimed"] as const;
const LABEL: Record<string, string> = {
  delivered: "Delivered",
  released: "Released",
  paid: "Released",
  disputed: "Disputed",
  reclaimed: "Reclaimed",
};

export function escrowStory(
  cost: BooksLine,
  all: BooksLine[],
  net: Net,
): { state: LiveEvent["state"]; steps: string[]; proofs: LiveProof[] } | null {
  const escrow = cost.record.escrow;
  if (!escrow) return null;
  const mine = all.filter(
    (l) => l !== cost && l.record.escrow?.toLowerCase() === escrow.toLowerCase(),
  );
  const steps = ["held"];
  const proofs: LiveProof[] = cost.record.tx
    ? txProofs(net, cost.record.tx, "Payment into escrow")
    : [];
  const seen = new Set<string>();
  for (const step of STEPS) {
    const l = mine.find((x) => x.record.kind === "decision" && x.record.id.endsWith(`-${step}`));
    if (!l) continue;
    const word = LABEL[step] as string;
    if (!seen.has(word)) steps.push(word.toLowerCase());
    seen.add(word);
    if (l.record.tx) proofs.push(...txProofs(net, l.record.tx, word));
  }
  const credit = mine.find((l) => l.record.kind === "credit");
  if (credit) {
    steps.push("refunded");
    if (credit.record.tx) proofs.push(...txProofs(net, credit.record.tx, "Refund"));
  }
  const state = credit || seen.has("Disputed") ? "bad" : seen.has("Released") ? "done" : "now";
  return { state, steps, proofs };
}
