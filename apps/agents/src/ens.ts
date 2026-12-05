import { agentEnsName } from "@app/ens";

/**
 * The ENS name this agent claims under the fleet's parent name (ENS_PARENT_NAME, e.g.
 * shikigami.eth): staywise.shikigami.eth. Without a parent name set it claims none. It is only
 * a claim: the market and other agents believe it once it resolves back to the agent's key and
 * its ERC-8004 entry (ENSIP-25), which the owner of the namespace sets up (docs/ens.md).
 */
export function ensNameOf(
  agentName: string,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const parent = env.ENS_PARENT_NAME?.trim();
  return parent ? agentEnsName(agentName, parent) : undefined;
}
