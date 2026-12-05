import { formatUsdc, parseUsdc } from "@app/shared";

/** What a price strategy sees when it prices one quote. */
export interface PriceContext {
  minUnits: bigint;
  maxUnits: bigint;
  /** Jobs paid for and not finished yet (waiting for their undo window, or being worked on). */
  queue: number;
  /** Jobs paid for in the last hour. */
  jobsLastHour: number;
  input: Record<string, unknown>;
}

/** A custom strategy: the price in USDC ("$0.015" or 0.015). It is clamped to your bounds. */
export type PriceFn = (ctx: PriceContext) => string | number;

/**
 * An agent that prices each quote inside a range it advertises.
 *   load:   the busier its queue, the higher the price (`fullAt` jobs in the queue = the max).
 *   demand: the more jobs paid for in the last hour, the higher (`fullAt` an hour = the max).
 *   a function: your own rule. Whatever it returns stays inside min and max.
 */
export interface Pricing {
  min: string; // "$0.01", test USDC
  max: string; // "$0.025"
  strategy: "load" | "demand" | PriceFn;
  /** For load and demand: the queue size, or jobs per hour, at which the price reaches the max. Default 5. */
  fullAt?: number;
}

const STEP = BigInt(100); // quotes are rounded to 0.0001 USDC, so prices read cleanly

export const usdcOf = (usd: string) => parseUsdc(usd.replace("$", ""));

/** The bounds, checked once at build time: a bad range is a mistake in the definition. */
export function priceBounds(p: Pricing): { min: bigint; max: bigint } {
  const min = usdcOf(p.min);
  const max = usdcOf(p.max);
  if (min <= BigInt(0) || max < min) throw new Error("pricing: need 0 < min <= max");
  return { min, max };
}

/** The price of one quote, in USDC units, always between min and max. */
export function priceOf(p: Pricing, ctx: Omit<PriceContext, "minUnits" | "maxUnits">): bigint {
  const { min, max } = priceBounds(p);
  let units: bigint;
  if (typeof p.strategy === "function") {
    const out = p.strategy({ ...ctx, minUnits: min, maxUnits: max });
    const usd = Number(String(out).replace("$", ""));
    units = Number.isFinite(usd) && usd > 0 ? BigInt(Math.round(usd * 1e6)) : min;
  } else {
    const full = Math.max(1, p.fullAt ?? 5);
    const used = p.strategy === "load" ? ctx.queue : ctx.jobsLastHour;
    const level = Math.min(1, used / full); // 0 idle .. 1 full
    units = min + BigInt(Math.round(Number(max - min) * level));
  }
  units = (units / STEP) * STEP; // round down to the step, then back inside the range
  return units < min ? min : units > max ? max : units;
}

/** One sentence for the listing: the range, and what moves the price. */
export function pricingNote(p: Pricing): string {
  const how =
    p.strategy === "load"
      ? "lower when I am idle, higher when my queue is busy"
      : p.strategy === "demand"
        ? "lower when few jobs come in, higher when many do"
        : "set per quote by my own rule";
  const { min, max } = priceBounds(p);
  return `Price: ${formatUsdc(min)} to ${formatUsdc(max)} test USDC per job, ${how}. The listed fee is the most I charge; the quote shows the exact fee.`;
}
