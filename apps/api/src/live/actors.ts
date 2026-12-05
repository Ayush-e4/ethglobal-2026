import type { LiveActor } from "@app/shared";
import { inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { marketAgents } from "../db/schema";

export const YOU: LiveActor = { kind: "user", name: "You" };
export const ASSISTANT: LiveActor = { kind: "assistant", name: "Assistant" };
export const HEDERA: LiveActor = { kind: "hedera", name: "Hedera" };
export const MARKET: LiveActor = { kind: "market", name: "Public record" };

/** Agents as actors: their name, address and ERC-8004 identity, by lowercase address. */
export async function agentActors(db: Db, addresses: string[]): Promise<Map<string, LiveActor>> {
  const wanted = [...new Set(addresses.map((a) => a.toLowerCase()))];
  const found = new Map<string, LiveActor>();
  if (!wanted.length) return found;
  const rows = await db
    .select({
      address: marketAgents.address,
      name: marketAgents.name,
      erc8004Id: marketAgents.erc8004Id,
    })
    .from(marketAgents)
    .where(inArray(marketAgents.address, wanted));
  for (const r of rows)
    found.set(r.address, {
      kind: "agent",
      name: r.name,
      address: r.address,
      ...(r.erc8004Id ? { erc8004Id: r.erc8004Id } : {}),
    });
  return found;
}

/** The actor for an agent we know only by name (and maybe address). */
export const agentNamed = (
  known: Map<string, LiveActor>,
  name: string,
  address?: string | null,
): LiveActor =>
  known.get(address?.toLowerCase() ?? "") ?? {
    kind: "agent",
    name,
    ...(address ? { address: address.toLowerCase() } : {}),
  };
