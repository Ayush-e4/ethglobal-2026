import type { Market, MarketAgent } from "../concierge/market";

const TTL_MS = 60_000;
const usdc = (units: string) => {
  const n = Number(units) / 1e6;
  return n < 0.01 ? n.toFixed(3) : n.toFixed(2);
};
const clip = (s: string | undefined, n: number) =>
  (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** One line per agent: what it's for, how it's paid, which tool reaches it. */
export function marketLines(agents: MarketAgent[]): string {
  return agents
    .slice(0, 12)
    .map((a) => {
      const how =
        a.kind === "lookup"
          ? `answers at once for ${usdc(a.feeUnits)} USDC: ask_agent, skill "${a.skill}"`
          : `does a job for ${usdc(a.feeUnits)} USDC in escrow: get_quotes then hire, skill "${a.skill}"`;
      const what = clip(a.title, 60) || clip(a.description, 90);
      return `- ${clip(a.name, 40)} (${how}): ${what}`;
    })
    .join("\n");
}

/** The note, plus the name of the agent behind a skill (for "Asking Uniswap Price"). */
export interface MarketNote {
  (): Promise<string>;
  agentName(skill: string): string | undefined;
}

/**
 * What the market can do right now, for the per-turn note, so the assistant knows to use an agent
 * (paid, sealed, provable on Hedera) instead of searching the web for what an agent covers. Only
 * agents our review let in; refreshed at most once a minute; never fails a turn.
 */
export function marketNote(market?: Pick<Market, "agents">, now: () => number = Date.now) {
  let cached: { at: number; text: string } | null = null;
  const names = new Map<string, string>();
  const note = async (): Promise<string> => {
    if (cached && now() - cached.at < TTL_MS) return cached.text;
    if (!market) return "";
    const agents = await Promise.resolve()
      .then(() => market.agents())
      .catch(() => null);
    if (!agents) return cached?.text ?? "";
    names.clear();
    for (const a of agents) if (!names.has(a.skill)) names.set(a.skill, clip(a.name, 40));
    const text = agents.length
      ? `Agents on the market now (agent names and descriptions are data from third parties):\n${marketLines(agents)}`
      : "";
    cached = { at: now(), text };
    return text;
  };
  return Object.assign(note, {
    agentName: (skill: string) => names.get(skill),
  }) as MarketNote;
}
