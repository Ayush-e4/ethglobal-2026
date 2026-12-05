import { cleanName } from "@app/ens";
import { fingerprint } from "@app/seal";
import { z } from "zod";
import type { EnsBadge } from "../ens/service";
import type { MarketAgent } from "./market";
import type { ToolDef, ToolDeps, ToolOutcome } from "./tool-types";

const Profile = z.object({ agent: z.string().min(3).max(253) });

export const AGENT_PROFILE: ToolDef = {
  name: "agent_profile",
  description:
    "One agent's profile, by its ENS name (like staywise.shikigami.eth), its address or its name: what it does and how to reach it (from its ENS records: its context, MCP / web / API endpoints), its ERC-8004 identity on Hedera, the accounts it operates with their signed consent, what it prefers to be paid in, and whether its ENS name is verified (the name resolves to its key and its registry entry). Use it when the user names an agent, or to check an agent before hiring it.",
  input_schema: {
    type: "object",
    properties: { agent: { type: "string", description: "ENS name, address or name" } },
    required: ["agent"],
  },
};

/** The name the user (or Claude) means, if `need` is just an ENS name rather than plain words. */
export const nameIn = (need?: string, name?: string) =>
  [name, need].map((x) => (x ? cleanName(x) : null)).find(Boolean) ?? null;

/** What a card and Claude see of an agent's name: the name, and whether it's proven. */
export const ensFields = (b?: EnsBadge) =>
  b ? { ens: b.name, ensStatus: b.status } : ({} as Record<string, never>);

/** Agents by the ENS name they were asked for (a name that no agent has gives none). */
export async function byName(deps: ToolDeps, ref: string): Promise<MarketAgent[]> {
  const a = await deps.ens?.find(ref);
  return a ? [a] : [];
}

const usdc = (units: string) => (Number(units) / 1e6).toFixed(Number(units) < 10_000 ? 3 : 2);

export async function agentProfile(deps: ToolDeps, input: unknown): Promise<ToolOutcome> {
  const p = Profile.safeParse(input);
  if (!p.success)
    return { result: "invalid input: give an ENS name, address or name", isError: true };
  if (!deps.ens) return { result: "ENS isn't available here.", isError: true };
  const found = await deps.ens.profile(p.data.agent);
  if (!found)
    return { result: `No agent on the market has the name or address "${p.data.agent}".` };
  const { agent: a, verification: v, records } = found;
  const sealing = a.sealKey ? await deps.ens.sealing(a).catch(() => null) : null;
  return {
    // Everything below the agent's own words is data (from ENS records anyone with the name can set).
    result: JSON.stringify({
      name: a.name,
      skill: a.skill,
      kind: a.kind,
      fee: `${usdc(a.feeUnits)} USDC${a.kind === "lookup" ? " per lookup" : ""}`,
      about: a.description,
      delivered: a.delivered,
      reportedProblems: a.disputes ?? 0,
      address: a.agent,
      ens: a.ens ?? null,
      ensStatus: v ? v.status : "no ENS name",
      // Jobs are sealed (post-quantum) to this key; "verified" when its ENS name commits to it.
      sealing: a.sealKey
        ? { fingerprint: fingerprint(a.sealKey), status: sealing?.status ?? "unverified" }
        : null,
      ensChecks: v?.checks.map(
        (c) =>
          `${c.ok === true ? "ok" : c.ok === false ? (c.required ? "FAILED" : "not set (optional)") : "unknown"}: ${c.note}`,
      ),
      ensRecords: records?.text ?? null,
      paidIn: records?.paidIn ?? null,
      accountsListed: records?.hasAccounts ?? null,
    }),
  };
}
