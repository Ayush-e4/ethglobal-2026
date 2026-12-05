import { describe, expect, it } from "vitest";
import { HOW_PAYING, howKey, INTRO, isFirstRun, STARTERS } from "./starters";

describe("starters", () => {
  it("has 3 or 4 distinct starters, each naming a market agent", () => {
    expect(STARTERS.length).toBeGreaterThanOrEqual(3);
    expect(STARTERS.length).toBeLessThanOrEqual(4);
    expect(new Set(STARTERS.map((s) => s.id)).size).toBe(STARTERS.length);
    for (const s of STARTERS) expect(s.agent && s.text && s.hint).toBeTruthy();
  });
  it("explains payment in three one-line steps", () => {
    expect(HOW_PAYING).toHaveLength(3);
    expect(INTRO).toContain("escrow");
  });
  it("keys the dismissal per user", () => {
    expect(howKey("a")).not.toBe(howKey("b"));
  });
  it("shows first-run to new and demo users only", () => {
    expect(isFirstRun(null, 0)).toBe(false);
    expect(isFirstRun({ isDemo: false }, 0)).toBe(true);
    expect(isFirstRun({ isDemo: false }, 3)).toBe(false);
    expect(isFirstRun({ isDemo: true }, 3)).toBe(true);
  });
});
