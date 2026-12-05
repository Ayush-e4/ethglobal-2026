/**
 * Which accounts pay gas, and how much each should hold. Read from env: every `*_ACCOUNT_ID`
 * the backend has, plus the MandateRegistry contract (it pays HIP-1215 scheduled payouts from
 * its own HBAR). HEDERA_ACCOUNT_ID (the operator) is the funder, so it is watched, never topped up.
 */
export type Tier = "funder" | "infra" | "agent";

export interface Watched {
  id: string;
  label: string;
  tier: Tier;
  /** Below this (HBAR) the account is topped up. */
  floor: number;
  /** A top-up brings it back to this (HBAR). */
  target: number;
}

export interface Limits {
  agentFloor: number;
  agentTarget: number;
  infraFloor: number;
  infraTarget: number;
  /** HBAR the funder always keeps for itself. */
  reserve: number;
}

export const DEFAULT_LIMITS: Limits = {
  agentFloor: 15,
  agentTarget: 40,
  infraFloor: 20,
  infraTarget: 50,
  reserve: 20,
};

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v && Number.isFinite(n) && n >= 0 ? n : d;
};

export function limitsFromEnv(e: Record<string, string | undefined>): Limits {
  const d = DEFAULT_LIMITS;
  const l: Limits = {
    agentFloor: num(e.WATCHDOG_AGENT_FLOOR, d.agentFloor),
    agentTarget: num(e.WATCHDOG_AGENT_TARGET, d.agentTarget),
    infraFloor: num(e.WATCHDOG_INFRA_FLOOR, d.infraFloor),
    infraTarget: num(e.WATCHDOG_INFRA_TARGET, d.infraTarget),
    reserve: num(e.WATCHDOG_FUNDER_RESERVE, d.reserve),
  };
  // A target at or under its floor would top up by nothing: keep it above.
  l.agentTarget = Math.max(l.agentTarget, l.agentFloor + 1);
  l.infraTarget = Math.max(l.infraTarget, l.infraFloor + 1);
  return l;
}

const INFRA: Record<string, string> = {
  RELAYER: "Relayer (pays x402 gas)",
  LOG_WRITER: "Log writer (HCS records)",
  SPONSOR: "Sponsor (Face ID wallets)",
  DEMO_WALLET: "Demo wallet",
};
const AGENT_NAMES: Record<string, string> = {
  STAYWISE: "StayWise",
  PRICEGUARD: "PriceGuard",
  SKYHOP: "SkyHop",
  BANKCHECK: "Bank Check",
  BROWSE: "Browse",
  UNISWAP_PRICE: "Uniswap Price",
  SWAP: "Uniswap Swap",
  SCOUT: "Scout",
  QUILL: "Quill",
  UNISWAP_TWAP: "Uniswap TWAP",
};
const ID = /^0\.0\.\d+$/;

export function watchedFromEnv(e: Record<string, string | undefined>, l: Limits): Watched[] {
  const out: Watched[] = [];
  const seen = new Set<string>();
  const add = (w: Watched) => {
    if (!ID.test(w.id) || seen.has(w.id)) return;
    seen.add(w.id);
    out.push(w);
  };
  const funder = e.HEDERA_ACCOUNT_ID;
  if (funder)
    add({
      id: funder,
      label: "Operator (funder)",
      tier: "funder",
      floor: l.reserve,
      target: l.reserve,
    });
  for (const [name, id] of Object.entries(e)) {
    const m = /^([A-Z0-9_]+)_ACCOUNT_ID$/.exec(name);
    if (!m || !id || m[1] === "HEDERA") continue;
    const key = m[1] as string;
    if (key in INFRA)
      add({
        id,
        label: INFRA[key] as string,
        tier: "infra",
        floor: l.infraFloor,
        target: l.infraTarget,
      });
    else
      add({
        id,
        label: AGENT_NAMES[key] ?? key.toLowerCase(),
        tier: "agent",
        floor: l.agentFloor,
        target: l.agentTarget,
      });
  }
  if (e.MANDATE_REGISTRY_ID)
    add({
      id: e.MANDATE_REGISTRY_ID,
      label: "MandateRegistry (scheduled payouts)",
      tier: "infra",
      floor: l.infraFloor,
      target: l.infraTarget,
    });
  return out;
}
