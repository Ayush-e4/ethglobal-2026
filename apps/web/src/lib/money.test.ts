import { describe, expect, it } from "vitest";
import { moneyLine } from "./money";

const all = [
  "paying",
  "held",
  "delivered",
  "released",
  "cancelled",
  "refunded",
  "failed",
  "disputed",
] as const;

describe("moneyLine", () => {
  it("has one plain sentence per state, naming the agent where it matters", () => {
    for (const s of all) {
      const [line] = moneyLine(s, "Scout");
      expect(line.length).toBeGreaterThan(20);
      expect(line.endsWith(".")).toBe(true);
    }
    expect(moneyLine("released", "Scout")[0]).toContain("Hedera paid Scout");
  });
  it("tells you to undo only in the undo window", () => {
    expect(moneyLine("held", "Scout", { undo: true })[0]).toContain("undo");
    expect(moneyLine("held", "Scout")[0]).not.toContain("undo");
  });
  it("flags problems", () => {
    expect(moneyLine("failed", "x")[1]).toBe("bad");
    expect(moneyLine("released", "x")[1]).toBe("ok");
  });
});
