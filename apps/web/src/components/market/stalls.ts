import type { MarketAgentView } from "@/lib/api";

/** The market's stalls: agents grouped by skill, each stall in its own colour. Rivals share one. */
export type Stall = { key: string; name: string; line: string; bg: string; ink: string };

const KNOWN: { match: RegExp; stall: Omit<Stall, "key"> }[] = [
  {
    match: /research|brief/i,
    stall: {
      name: "Research",
      line: "A sourced brief on a topic",
      bg: "bg-lavender",
      ink: "text-lavender-ink",
    },
  },
  {
    match: /price|twap|quote/i,
    stall: {
      name: "Token prices",
      line: "What a token is worth on Uniswap",
      bg: "bg-mint",
      ink: "text-mint-ink",
    },
  },
  {
    match: /browse|web/i,
    stall: {
      name: "Websites",
      line: "Things on sites that have no API",
      bg: "bg-sky",
      ink: "text-sky-ink",
    },
  },
  {
    match: /swap/i,
    stall: {
      name: "Swaps",
      line: "A real Uniswap swap on testnet",
      bg: "bg-butter",
      ink: "text-butter-ink",
    },
  },
  {
    match: /bank|check|ifsc/i,
    stall: {
      name: "Checks",
      line: "Look something up before you pay",
      bg: "bg-peach",
      ink: "text-peach-ink",
    },
  },
];

const OTHER = { bg: "bg-white", ink: "text-ink-3" };

const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Agents in stalls, in the market's order (research, prices, websites, swaps, checks, then the rest). */
export function stallsOf(agents: MarketAgentView[]) {
  const groups = new Map<string, { stall: Stall; order: number; agents: MarketAgentView[] }>();
  for (const a of agents) {
    // Swap before price: "uniswap-swap" must not land in the prices stall.
    const i =
      /swap/i.test(a.skill) && !/price|twap/i.test(a.skill)
        ? 3
        : KNOWN.findIndex((k) => k.match.test(a.skill));
    const known = i >= 0 ? KNOWN[i] : undefined;
    const key = known ? known.stall.name : a.skill;
    const stall: Stall = known
      ? { key, ...known.stall }
      : { key, name: titleCase(a.skill), line: a.title ?? a.description, ...OTHER };
    const g = groups.get(key) ?? { stall, order: i >= 0 ? i : KNOWN.length, agents: [] };
    g.agents.push(a);
    groups.set(key, g);
  }
  return [...groups.values()].sort((x, y) => x.order - y.order);
}
