import { parseUsdc } from "@app/shared";

/**
 * Standing orders' caps, enforced in code on every proposal, every Start and every run. From env,
 * with the defaults docs/standing-orders.md gives.
 */
export interface StandingLimits {
  maxActive: number; // running or paused orders one person may have
  perUserDayUnits: bigint; // what one person's orders may spend in 24 hours, together
  demoDayUnits: bigint; // what every demo account's orders may spend in 24 hours, together
  maxBudgetUnits: bigint; // the most one order may spend
  maxDays: number; // the longest one order may run
  minMinutes: number; // the shortest interval for a lookup agent
  failuresToPause: number; // failed runs in a row before it pauses
  proposalMinutes: number; // how long a card's Start works
}

const usdc = (v: string | undefined, fallback: string) => {
  try {
    return parseUsdc(v && /^\d+(\.\d{1,6})?$/.test(v) ? v : fallback);
  } catch {
    return parseUsdc(fallback);
  }
};
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v && Number.isInteger(n) && n > 0 ? n : fallback;
};

export function standingLimits(
  env: Record<string, string | undefined> = process.env,
): StandingLimits {
  return {
    maxActive: num(env.STANDING_MAX_ACTIVE, 5),
    perUserDayUnits: usdc(env.STANDING_USDC_PER_USER_DAY, "0.20"),
    demoDayUnits: usdc(env.STANDING_DEMO_USDC_PER_DAY, "0.50"),
    maxBudgetUnits: usdc(env.STANDING_MAX_BUDGET_USDC, "1.00"),
    maxDays: num(env.STANDING_MAX_DAYS, 7),
    minMinutes: 10,
    failuresToPause: 3,
    proposalMinutes: 60,
  };
}
