import { agentRegistry, Erc8004Client } from "@app/erc8004";
import type { Address } from "viem";
import { ttlCache } from "./cache";
import type { EnsReads } from "./reader";
import { sepoliaClient, viemEnsReads } from "./reader";
import { type RegistryReads, type Verification, verifyAgentName } from "./verify";

/**
 * The agent's ERC-8004 id, from its own card (GET <endpoint>/.well-known/agent-card.json), and
 * only if the registry says its signing key owns that id (so a card can't borrow an identity).
 * Null: the agent has no such identity. Throws when the card or the registry couldn't be reached.
 */
export async function findAgentId(
  d: { registry: RegistryReads; fetchImpl?: typeof fetch },
  agent: { signer: Address; endpoint: string },
): Promise<bigint | null> {
  const base = agent.endpoint.endsWith("/") ? agent.endpoint : `${agent.endpoint}/`;
  const res = await (d.fetchImpl ?? fetch)(new URL(".well-known/agent-card.json", base), {
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`card: HTTP ${res.status}`);
  const card = (await res.json()) as {
    registrations?: { agentId: number | string; agentRegistry: string }[];
  };
  const named = card.registrations?.find(
    (r) => r.agentRegistry?.toLowerCase() === agentRegistry.toLowerCase(),
  );
  if (!named) return null;
  const id = BigInt(named.agentId);
  const owner = await d.registry.ownerOf(id);
  return owner.toLowerCase() === agent.signer.toLowerCase() ? id : null;
}

export interface Counterparty {
  name: string; // the ENS name it claims
  signer: Address; // the key that signed its listing
  endpoint: string; // its API (where its agent card is)
  agentId?: bigint | null; // if you already know it
}

const TTL = { verified: 5 * 60_000, mismatch: 60_000, unreachable: 0 } as const;

/**
 * The one call an agent makes before it hires another: name → ERC-8004 → signing key (ENSIP-25),
 * cached (a verified agent for 5 minutes, a mismatch for 1, a failed lookup not at all).
 *
 *   const ens = ensVerifier();
 *   assertHirable(await ens.verify({ name, signer, endpoint }));   // throws EnsMismatchError
 *
 * Reads Sepolia through SEPOLIA_RPC_URL (or a public default) and Hedera through the usual RPC.
 */
export function ensVerifier(
  d: {
    ens?: EnsReads;
    registry?: RegistryReads;
    fetchImpl?: typeof fetch;
    now?: () => number;
  } = {},
) {
  const ens = d.ens ?? viemEnsReads(sepoliaClient());
  const registry = d.registry ?? new Erc8004Client();
  const cache = ttlCache<Verification>((v) => TTL[v.status], d.now);
  return {
    verify(c: Counterparty): Promise<Verification> {
      const key = `${c.name.toLowerCase()}|${c.signer.toLowerCase()}`;
      return cache.get(key, async () => {
        let agentId = c.agentId ?? null;
        if (c.agentId === undefined) {
          try {
            agentId = await findAgentId({ registry, fetchImpl: d.fetchImpl }, c);
          } catch {
            // The card or the registry couldn't be reached: nothing is proven either way.
            return {
              status: "unreachable",
              name: c.name,
              signer: c.signer,
              agentId: null,
              checks: [
                {
                  id: "owner",
                  ok: null,
                  required: true,
                  note: "the agent's card or the registry could not be reached",
                },
              ],
              reason: "the agent's card or the registry could not be reached",
            };
          }
        }
        return verifyAgentName({ ens, registry }, { name: c.name, signer: c.signer, agentId });
      });
    },
    clear: () => cache.clear(),
  };
}
export type EnsVerifier = ReturnType<typeof ensVerifier>;
