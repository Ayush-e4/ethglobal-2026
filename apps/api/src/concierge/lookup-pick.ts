import type { Choice } from "@app/shared";
import { commitmentOf, recordOf } from "./auction";
import type { MarketAgent } from "./market";
import { rankBids } from "./ranking";
import type { ToolDeps } from "./tool-types";

export interface Picked {
  agent: MarketAgent;
  choice: Choice;
  commitment: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Which lookup agent answers: the best of those serving the skill, ranked like quotes are (fee
 * per answer, record, trust), or the one the person named. Nothing is paid here. Returns what to
 * tell the person when no agent can be asked.
 */
export async function chooseLookup(
  deps: Pick<ToolDeps, "market" | "ens">,
  skill: string,
  named?: string,
): Promise<Picked | { result: string }> {
  const serving = (await deps.market.agents(skill)).filter((a) => a.kind === "lookup" && a.form);
  if (serving.length === 0)
    return { result: `No lookup agent answers "${skill}". Use get_quotes for jobs.` };
  const badges = (await deps.ens?.badges(serving)) ?? new Map();
  const seals = await Promise.all(
    serving.map(async (a) =>
      a.sealKey ? ((await deps.ens?.sealing(a).catch(() => null))?.status ?? "unverified") : "none",
    ),
  );
  const ranked = rankBids(
    serving.map((a, i) => ({
      key: a.agent,
      agent: a.name,
      address: a.agent,
      feeUnits: BigInt(a.feeUnits),
      ...recordOf(a),
      ens: badges.get(a.agent.toLowerCase())?.status ?? "none",
      reviewed: true,
      seal: seals[i] ?? "none",
    })),
  );
  const agentOf = (key: string) => serving.find((a) => a.agent === key);
  const eligible = ranked.filter((r) => r.rank !== null);
  const commitment = commitmentOf(ranked);
  const pick = named
    ? serving.find(
        (a) =>
          same(a.name, named) ||
          same(a.agent, named) ||
          same(badges.get(a.agent.toLowerCase())?.name ?? a.ens ?? "", named),
      )
    : agentOf(eligible[0]?.key ?? "");
  if (named && !pick)
    return {
      result: `No lookup agent named "${named.slice(0, 80)}" answers "${skill}". Those that do: ${serving.map((a) => a.name).join(", ")}.`,
    };
  const mine = ranked.find((r) => r.key === pick?.agent);
  if (!pick || !mine || mine.rank === null)
    return {
      result: `No lookup agent for "${skill}" can be asked: ${
        mine?.left ?? ranked.map((r) => `${r.agent} (${r.left})`).join("; ")
      }. Nothing was charged.`,
    };
  const only = eligible.length === 1;
  return {
    agent: pick,
    commitment,
    choice: {
      why: named
        ? `You asked for ${pick.name}.`
        : only
          ? "The only agent that answers this."
          : mine.reason,
      considered: eligible.length,
      ...(named ? { named: true } : {}),
      others: eligible
        .filter((r) => r.key !== pick.agent)
        .slice(0, 5)
        .map((r) => ({
          agent: r.agent,
          feeUnits: (agentOf(r.key)?.feeUnits ?? "0").toString(),
          why: r.reason,
        })),
    },
  };
}
