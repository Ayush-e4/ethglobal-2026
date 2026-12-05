import {
  accountsKey,
  cleanName,
  type EnsReads,
  type EnsVerifier,
  HEDERA_CHAIN_ID,
  PAYMENT_KEY,
  parsePaymentPreference,
  SHIKIGAMI_KEYS,
  sealKeyCheck,
  ttlCache,
  type Verification,
} from "@app/ens";
import { fingerprint } from "@app/seal";
import type { Market, MarketAgent } from "../concierge/market";
import { decideSealKey, type SealKey } from "../seal/keys";

/** What the app shows next to an agent: its name, and whether the name is proven to be it. */
export interface EnsBadge {
  name: string;
  /** verified: proven. mismatch: it claims a name that isn't proven to be it. */
  status: "verified" | "mismatch";
}

const TEXT_KEYS = [
  "description",
  "agent-context",
  "agent-endpoint[web]",
  "agent-endpoint[x402]",
  "agent-endpoint[mcp]",
  SHIKIGAMI_KEYS.skill,
  SHIKIGAMI_KEYS.hedera,
  SHIKIGAMI_KEYS.fee,
] as const;

/**
 * ENS in the product. An agent claims a name in its signed listing; the claim is believed only
 * when the name resolves back to the agent's key and its ERC-8004 entry (@app/ens verifyAgentName).
 * Reads go through a Sepolia RPC and are cached; if ENS can't be reached the market works as
 * before, just without the badge (and, unless ENS_STRICT is set, without holding up a hire).
 */
export function ensService(d: {
  verifier: Pick<EnsVerifier, "verify">;
  reads: EnsReads;
  market: Pick<Market, "all">;
  enforce?: boolean; // refuse to pay an agent whose claimed name contradicts its identity (default)
  strict?: boolean; // ...and one whose name couldn't be checked at all
  now?: () => number;
}) {
  const enforce = d.enforce ?? true;
  const recordCache = ttlCache<RecordsView | null>((v) => (v ? 5 * 60_000 : 0), d.now);

  const verification = (a: MarketAgent): Promise<Verification | null> =>
    a.ens
      ? d.verifier.verify({ name: a.ens, signer: a.agent, endpoint: a.endpoint })
      : Promise.resolve(null);

  const badgeOf = (a: MarketAgent, v: Verification | null): EnsBadge | null =>
    a.ens && v && v.status !== "unreachable"
      ? { name: v.name, status: v.status === "verified" ? "verified" : "mismatch" }
      : null;

  const byAddress = async (address: string) =>
    (await d.market.all()).find((a) => a.agent.toLowerCase() === address.toLowerCase()) ?? null;

  async function records(name: string): Promise<RecordsView | null> {
    return recordCache.get(name, async () => {
      try {
        const text: Record<string, string> = {};
        await Promise.all(
          TEXT_KEYS.map(async (k) => {
            const v = await d.reads.text(name, k).catch(() => null);
            if (v) text[k] = v;
          }),
        );
        const pay = await d.reads.data(name, PAYMENT_KEY).catch(() => null);
        const accounts = await d.reads.data(name, accountsKey(HEDERA_CHAIN_ID)).catch(() => null);
        return {
          text,
          paidIn: pay ? parsePaymentPreference(pay) : null,
          hasAccounts: !!accounts,
        };
      } catch {
        return null;
      }
    });
  }

  const sealCache = ttlCache<SealKey>(
    (k) => (k.status === "verified" ? 5 * 60_000 : 60_000),
    d.now,
  );

  return {
    /**
     * The key to seal a job to for this agent: its listing's key, "verified" only when its ENS
     * name is proven to be it and commits to that key, refused when its ENS record says another.
     */
    sealing(a: MarketAgent): Promise<SealKey> {
      if (!a.sealKey) return Promise.resolve({ status: "none" });
      const sealKey = a.sealKey;
      return sealCache.get(`${a.agent.toLowerCase()}|${sealKey.slice(0, 24)}`, async () => {
        if (!a.ens) return decideSealKey(a, false, "unset");
        const [v, seal] = await Promise.all([
          verification(a).catch(() => null),
          sealKeyCheck(d.reads, a.ens, fingerprint(sealKey)).catch(() => null),
        ]);
        return decideSealKey(a, v?.status === "verified", seal?.state ?? "unreachable");
      });
    },

    /** Name badges for these agents (agents with no claim, or whose name can't be checked now, have none). */
    async badges(agents: MarketAgent[]): Promise<Map<string, EnsBadge>> {
      const out = new Map<string, EnsBadge>();
      await Promise.all(
        agents.map(async (a) => {
          const b = badgeOf(a, await verification(a).catch(() => null));
          if (b) out.set(a.agent.toLowerCase(), b);
        }),
      );
      return out;
    },

    /** Why this agent must not be paid (its claimed name contradicts its identity), or null. */
    async refusal(address: string): Promise<string | null> {
      const a = await byAddress(address).catch(() => null);
      if (!a?.ens || !enforce) return null;
      const v = await verification(a).catch(() => null);
      if (!v) return null;
      if (v.status === "mismatch" || (d.strict && v.status === "unreachable"))
        return `${a.name} claims the ENS name ${a.ens}, but it isn't proven to be this agent (${v.reason ?? "it couldn't be checked"}). Nothing was charged.`;
      return null;
    },

    /** One agent by ENS name or address, with its name's verification and records. */
    async profile(ref: string) {
      const a = await this.find(ref);
      if (!a) return null;
      const v = await verification(a).catch(() => null);
      return {
        agent: a,
        verification: v,
        badge: badgeOf(a, v),
        records: a.ens ? await records(a.ens) : null,
      };
    },

    /**
     * Finds an agent by ENS name (the name it claims, or one whose Hedera address is its key) or
     * by address. Only a name is looked up: nothing else is sent to ENS.
     */
    async find(ref: string): Promise<MarketAgent | null> {
      const all = await d.market.all();
      if (/^0x[0-9a-fA-F]{40}$/.test(ref))
        return all.find((a) => a.agent.toLowerCase() === ref.toLowerCase()) ?? null;
      const name = cleanName(ref);
      if (!name) return null;
      const claimed = all.find((a) => a.ens && cleanName(a.ens) === name);
      if (claimed) return claimed;
      const addr = await d.reads.addr(name, HEDERA_CHAIN_ID).catch(() => null);
      return addr ? (all.find((a) => a.agent.toLowerCase() === addr.toLowerCase()) ?? null) : null;
    },

    verification,
    records,
  };
}

export interface RecordsView {
  text: Record<string, string>;
  paidIn: { chainId: number; token: string | null }[] | null;
  hasAccounts: boolean;
}
export type EnsService = ReturnType<typeof ensService>;
