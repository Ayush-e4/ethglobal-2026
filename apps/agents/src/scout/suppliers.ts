import type { Hire } from "./config";
import type { Candidate } from "./procure";
import { type AgentRecord, marketRecord, type Verdict } from "./trust";

/**
 * Supplier discovery. For a skill, Scout lists every agent on the market that sells it, reads each
 * one's record the way it always has (trust.ts) and keeps the candidates with what they ask.
 * The agents in Scout's settings are always among them (with their pinned endpoint and account);
 * `exclude` drops an agent by address or name; `pinnedOnly` turns discovery off, so Scout buys
 * from its settings alone, as it did before. A short cache keeps it from asking the market on
 * every brief. With one candidate, Scout hires it as before.
 */
export interface SupplierDeps {
  marketUrl: string;
  /** Agents in Scout's settings: always candidates for their skill. */
  fixed: Hire[];
  /** The checks of trust.ts, plus the sealing key check (sealed-hire.ts). */
  verify: (r: AgentRecord) => Promise<Verdict>;
  /** An account's EVM address (Hedera mirror). */
  address: (accountId: string) => Promise<string>;
  exclude?: string[];
  pinnedOnly?: boolean;
  ttlMs?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

interface ListedAgent {
  address: string;
  skill: string;
  kind?: string;
  review?: { status?: string } | null;
}

export class Suppliers {
  private cache = new Map<string, { at: number; found: Candidate[] }>();

  constructor(private readonly d: SupplierDeps) {}

  /** Every candidate for the skill, cached for `ttlMs` (a minute by default). */
  async candidates(skill: string): Promise<Candidate[]> {
    const now = (this.d.now ?? Date.now)();
    const hit = this.cache.get(skill);
    if (hit && now - hit.at < (this.d.ttlMs ?? 60_000)) return hit.found;
    const found = await this.find(skill);
    this.cache.set(skill, { at: now, found });
    return found;
  }

  /** The lowest price among the candidates that pass their checks, or null: for pricing a brief. */
  async cheapest(skill: string): Promise<bigint | null> {
    const prices = (await this.candidates(skill).catch(() => []))
      .filter((c) => c.verdict.ok)
      .map((c) => c.hire.feeUnits);
    return prices.length ? prices.reduce((m, p) => (p < m ? p : m)) : null;
  }

  private excluded(c: Candidate) {
    const out = (this.d.exclude ?? []).map((e) => e.toLowerCase());
    return out.includes(c.address.toLowerCase()) || out.includes(c.hire.name.toLowerCase());
  }

  private async find(skill: string): Promise<Candidate[]> {
    const byAddress = new Map<string, Candidate>();
    for (const h of this.d.fixed.filter((x) => x.skill === skill)) {
      const address = await this.d.address(h.accountId).catch(() => null);
      const c = address && (await this.candidate(address, h));
      if (c) byAddress.set(address.toLowerCase(), c);
    }
    if (!this.d.pinnedOnly)
      for (const address of await this.listed(skill)) {
        if (byAddress.has(address.toLowerCase())) continue;
        const c = await this.candidate(address);
        if (c) byAddress.set(address.toLowerCase(), c);
      }
    return [...byAddress.values()].filter((c) => !this.excluded(c));
  }

  /** Approved lookup agents for this skill, from the market's list. [] if the market is down. */
  private async listed(skill: string): Promise<string[]> {
    const base = this.d.marketUrl.endsWith("/") ? this.d.marketUrl : `${this.d.marketUrl}/`;
    const res = await (this.d.fetchImpl ?? fetch)(new URL("market/agents", base), {
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    const all = res?.ok ? ((await res.json().catch(() => null)) as ListedAgent[] | null) : null;
    return (Array.isArray(all) ? all : [])
      .filter((a) => a.skill === skill && a.kind === "lookup" && a.review?.status === "approved")
      .map((a) => a.address);
  }

  /** One agent as a candidate: its record from the market, checked. Null if it can't be used. */
  private async candidate(address: string, fixed?: Hire): Promise<Candidate | null> {
    const r = await marketRecord(this.d.marketUrl, address, this.d.fetchImpl);
    if (!r) return null;
    const l = r.listing;
    // Its price is what its signed listing says now, whoever pinned it.
    let hire = fixed && l ? { ...fixed, feeUnits: BigInt(l.feeUnits) } : fixed;
    if (!hire) {
      if (l?.kind !== "lookup") return null;
      // Paid to the account it signed for, and that account must be its own key's.
      const paysTo = await this.d.address(l.hederaAccount).catch(() => null);
      if (paysTo?.toLowerCase() !== address.toLowerCase()) return null;
      hire = {
        skill: l.skill,
        name: l.name,
        endpoint: l.endpoint,
        accountId: l.hederaAccount,
        feeUnits: BigInt(l.feeUnits),
      };
    }
    const verdict = await this.d
      .verify(r)
      .catch(
        (e): Verdict => ({ ok: false, reason: `couldn't check it (${String(e).slice(0, 80)})` }),
      );
    return {
      hire,
      address,
      verdict,
      record: { delivered: r.delivered, disputes: r.disputes, rating: r.rating },
    };
  }
}
