/**
 * Verify before paying. Before Scout subcontracts an agent it recomputes that agent's record from
 * the market's own data (review status, signed deliveries, reported problems, ratings, ERC-8004
 * identity) and skips it if the record fails a simple rule. Each rule is one small `Verifier`:
 * another (an ENS check, say) is added by appending to the list passed to `verifyAgent`.
 */
export interface AgentRecord {
  address: string;
  review: { status: string } | null; // approved / failed / suspended: our marketplace review
  delivered: number; // jobs it delivered (its signed delivery records)
  disputes: number; // problems buyers reported
  rating: { average: number; count: number } | null; // paying buyers' ratings
  erc8004: { agentId: string } | null; // its on-chain identity
  sealKey?: string; // its public sealing key, from its signed listing
  ens?: string; // the ENS name it claims, from the same listing
  /** What it signed about itself: where it answers, who it is paid to, and its listed fee. */
  listing?: {
    name: string;
    skill: string;
    kind?: string;
    endpoint: string;
    hederaAccount: string;
    feeUnits: string;
  };
}

export interface Verdict {
  ok: boolean;
  reason: string; // plain words: goes on the books
  /** The key to seal this agent's input to, and how far it is vouched for (sealed-hire.ts). */
  seal?: { key: string; address: string; status: "verified" | "unverified" };
}

export type Verifier = (r: AgentRecord) => Verdict | Promise<Verdict>;

const pass = (reason: string): Verdict => ({ ok: true, reason });
const fail = (reason: string): Verdict => ({ ok: false, reason });

export const reviewed: Verifier = (r) =>
  r.review?.status === "approved"
    ? pass("the market's review approved it")
    : fail(`the market's review says ${r.review?.status ?? "not reviewed"}`);

/** At most 1 reported problem, or one in five jobs once it has a record. */
export const fewProblems: Verifier = (r) =>
  r.disputes <= 1 || r.disputes / Math.max(1, r.delivered) <= 0.2
    ? pass(`${r.delivered} delivered, ${r.disputes} reported`)
    : fail(`${r.disputes} problems reported against ${r.delivered} delivered`);

export const fairlyRated: Verifier = (r) =>
  !r.rating || r.rating.count < 3 || r.rating.average >= 3
    ? pass(
        r.rating ? `rated ${r.rating.average.toFixed(1)}★ by ${r.rating.count}` : "not rated yet",
      )
    : fail(`rated only ${r.rating.average.toFixed(1)}★ by ${r.rating.count} buyers`);

export const DEFAULT_VERIFIERS: Verifier[] = [reviewed, fewProblems, fairlyRated];

/** Runs every rule; the first failure decides. Notes whether it has an ERC-8004 identity. */
export async function verifyAgent(r: AgentRecord, rules: Verifier[] = DEFAULT_VERIFIERS) {
  const said: string[] = [];
  for (const rule of rules) {
    const v = await rule(r);
    if (!v.ok) return { ok: false, reason: v.reason };
    said.push(v.reason);
  }
  said.push(r.erc8004 ? `ERC-8004 agent #${r.erc8004.agentId}` : "no ERC-8004 identity found");
  return { ok: true, reason: said.join("; ") };
}

/** The agent's record as the market serves it (GET /market/agents/:address). Null if unreachable. */
export async function marketRecord(
  marketUrl: string,
  address: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AgentRecord | null> {
  const base = marketUrl.endsWith("/") ? marketUrl : `${marketUrl}/`;
  const res = await fetchImpl(new URL(`market/agents/${address}`, base), {
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const j = (await res.json().catch(() => null)) as {
    review?: { status?: string } | null;
    delivered?: number;
    disputes?: number;
    rating?: { average?: number; count?: number } | null;
    erc8004?: { agentId?: string } | null;
    signedListing?: {
      record?: {
        sealKey?: string;
        ens?: string;
        name?: string;
        skill?: string;
        kind?: string;
        endpoint?: string;
        hederaAccount?: string;
        feeUnits?: string;
      };
    } | null;
  } | null;
  if (!j) return null;
  const l = j.signedListing?.record;
  return {
    address,
    review: j.review?.status ? { status: j.review.status } : null,
    delivered: j.delivered ?? 0,
    disputes: j.disputes ?? 0,
    rating:
      j.rating && typeof j.rating.average === "number"
        ? { average: j.rating.average, count: j.rating.count ?? 0 }
        : null,
    erc8004: j.erc8004?.agentId ? { agentId: String(j.erc8004.agentId) } : null,
    ...(l?.sealKey ? { sealKey: l.sealKey } : {}),
    ...(l?.ens ? { ens: l.ens } : {}),
    ...(l?.name && l.skill && l.endpoint && l.hederaAccount && l.feeUnits
      ? {
          listing: {
            name: l.name,
            skill: l.skill,
            ...(l.kind ? { kind: l.kind } : {}),
            endpoint: l.endpoint,
            hederaAccount: l.hederaAccount,
            feeUnits: l.feeUnits,
          },
        }
      : {}),
  };
}
