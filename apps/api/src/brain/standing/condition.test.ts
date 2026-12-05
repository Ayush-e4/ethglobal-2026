import { describe, expect, it } from "vitest";
import { conditionText, evaluate, firstNumber, readValue } from "./condition";
import { standingLimits } from "./config";
import { nextRun, scheduleText } from "./schedule";
import { priced } from "./testkit";

const c = (kind: "always" | "below" | "above" | "crosses", threshold: number | null = 3000) => ({
  kind,
  field: "Price",
  threshold,
});

describe("reading the number a condition compares", () => {
  it("takes what follows '=' on the named line (any case), else the first line", () => {
    expect(readValue(priced(3412.5), "Price")).toEqual({
      value: 3412.5,
      text: "1 ETH = 3,412.50 USDC",
    });
    expect(readValue(priced(2950), "price").value).toBe(2950);
    expect(readValue(priced(2950), null).value).toBe(2950);
    // Another agent names the same number differently: "Price" still finds "TWAP price".
    const twap = { title: "t", lines: [{ label: "TWAP price", value: "1 WETH = 1,341.90 USDC" }] };
    expect(readValue(twap, "Price").value).toBe(1341.9);
    const odd = { title: "t", lines: [{ label: "Rate", value: "about 0.00001234 BTC" }] };
    expect(readValue(odd, "Rate").value).toBe(0.00001234);
  });

  it("has no number when the line is missing or says none (and keeps the title as text)", () => {
    expect(readValue(priced(1), "Volume")).toEqual({
      value: null,
      text: "1 ETH = 1 USDC on Uniswap v3",
    });
    expect(
      readValue({ title: "t", lines: [{ label: "Price", value: "n/a" }] }, "Price").value,
    ).toBe(null);
    expect(firstNumber("1.2e-7 WBTC")).toBe(1.2e-7);
    expect(firstNumber("-3,000.5")).toBe(-3000.5);
  });
});

describe("evaluating a condition, with no model", () => {
  it("below and above tell once and stop; always tells every run", () => {
    expect(evaluate(c("below"), 2999.99, null)).toEqual({ fire: true, once: true });
    expect(evaluate(c("below"), 3000, null)).toEqual({ fire: false, once: true });
    expect(evaluate(c("above"), 3000.01, 2900)).toEqual({ fire: true, once: true });
    expect(evaluate(c("always", null), null, null)).toEqual({ fire: true, once: false });
  });

  it("crosses tells each time the number crosses, in either direction, never on the first run", () => {
    expect(evaluate(c("crosses"), 2900, null).fire).toBe(false);
    expect(evaluate(c("crosses"), 3010, 2990).fire).toBe(true);
    expect(evaluate(c("crosses"), 2990, 3010).fire).toBe(true);
    expect(evaluate(c("crosses"), 3020, 3010).fire).toBe(false);
    expect(evaluate(c("crosses"), 3010, 2990).once).toBe(false);
  });

  it("a numeric condition with no number, or no threshold, never fires", () => {
    expect(evaluate(c("below"), null, 2900).fire).toBe(false);
    expect(evaluate(c("below", null), 10, null).fire).toBe(false);
  });

  it("reads as plain words on the card", () => {
    expect(conditionText(c("below"))).toBe("Tells you once when Price is below 3,000, then stops.");
    expect(conditionText(c("crosses", 2.5))).toBe("Tells you each time Price crosses 2.5.");
    expect(conditionText(c("always", null))).toBe("Reports every run.");
  });
});

describe("the schedule", () => {
  it("runs every N minutes, or once a day at a local time", () => {
    const at = new Date("2026-12-05T10:03:20Z");
    const every = { everyMinutes: 10, dailyAt: null, timezone: "UTC" };
    expect(nextRun(every, at).toISOString()).toBe("2026-12-05T10:13:20.000Z");
    const daily = { everyMinutes: null, dailyAt: "09:00", timezone: "Asia/Kolkata" };
    expect(nextRun(daily, at).toISOString()).toBe("2026-12-06T03:30:00.000Z"); // 09:00 IST
    expect(nextRun(daily, new Date("2026-12-05T03:00:00Z")).toISOString()).toBe(
      "2026-12-05T03:30:00.000Z",
    );
    expect(nextRun(daily, new Date("2026-12-05T03:30:00Z")).toISOString()).toBe(
      "2026-12-06T03:30:00.000Z",
    ); // at the time itself: the next day
  });

  it("says how often in words", () => {
    expect(scheduleText({ everyMinutes: 10, dailyAt: null, timezone: "UTC" })).toBe(
      "every 10 minutes",
    );
    expect(scheduleText({ everyMinutes: 180, dailyAt: null, timezone: "UTC" })).toBe(
      "every 3 hours",
    );
    expect(scheduleText({ everyMinutes: null, dailyAt: "09:00", timezone: "Asia/Kolkata" })).toBe(
      "every day at 09:00 (Asia/Kolkata)",
    );
  });
});

describe("the caps", () => {
  it("default to 5 orders, 0.20 USDC a person a day, 0.50 for all demo accounts, 10 minutes", () => {
    const l = standingLimits({});
    expect(l).toMatchObject({ maxActive: 5, maxDays: 7, minMinutes: 10, failuresToPause: 3 });
    expect([l.perUserDayUnits, l.demoDayUnits, l.maxBudgetUnits]).toEqual([
      200_000n,
      500_000n,
      1_000_000n,
    ]);
    const set = standingLimits({ STANDING_USDC_PER_USER_DAY: "0.05", STANDING_MAX_ACTIVE: "2" });
    expect([set.perUserDayUnits, set.maxActive]).toEqual([50_000n, 2]);
    expect(standingLimits({ STANDING_USDC_PER_USER_DAY: "lots" }).perUserDayUnits).toBe(200_000n);
  });
});
