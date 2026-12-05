/** "Why this agent?": one line from the agent's own listing and record. */
export function whyAgent(a: {
  description: string;
  model?: string;
  ensStatus?: "verified" | "mismatch";
  rating?: { average: number; count: number };
  disputes?: number;
}): string {
  const first = a.description.split(/(?<=[.!?])\s/)[0]?.trim();
  const bits = [a.model ?? first ?? "Listed on the open market"];
  bits.push(
    a.ensStatus === "verified" ? "its ENS name is verified" : "signs its own quotes and deliveries",
  );
  if (a.rating && a.rating.count > 0)
    bits.push(`${a.rating.average.toFixed(1)} from ${a.rating.count} paid hires`);
  return bits.join(" · ");
}

/** The delivered-count sentence, as in the market: lookup agents say "paid answers". */
export function deliveredLine(a: {
  delivered?: number;
  kind?: "booking" | "lookup";
}): string | null {
  if (a.delivered === undefined) return null;
  const noun = a.kind === "lookup" ? "paid answer" : "job";
  if (a.delivered === 0) return `No ${noun}s delivered yet`;
  return `${a.delivered} ${noun}${a.delivered === 1 ? "" : "s"} delivered`;
}
