import { normalize } from "viem/ens";

/** An agent's label under the fleet's parent name: "Bank Check" → "bank-check". */
export function agentLabel(agentName: string): string {
  const label = agentName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!label) throw new Error(`no ENS label can be made from "${agentName}"`);
  return label;
}

/** The name an agent has under the fleet: StayWise + shikigami.eth → staywise.shikigami.eth. */
export const agentEnsName = (agentName: string, parent: string) =>
  `${agentLabel(agentName)}.${normalize(parent)}`;

/** A name that is safe to resolve (ENSIP-15 normalised), or null if it is not a name. */
export function cleanName(input: string): string | null {
  const s = input.trim();
  if (!s.includes(".") || s.length > 253 || /\s|^0x/i.test(s)) return null;
  try {
    return normalize(s);
  } catch {
    return null;
  }
}
