import type { BooksRecord } from "@app/records";
import { describe, expect, it } from "vitest";
import {
  costPlus,
  DEFAULT_INFERENCE_UNITS,
  expectedCost,
  pricingOf,
  typicalInference,
} from "./pricing";

const range = {
  floorUnits: BigInt(12_000),
  ceilingUnits: BigInt(20_000),
  marginUnits: BigInt(12_000),
};

describe("cost-plus pricing", () => {
  it("adds the margin it aims for to what the brief should cost", () => {
    expect(costPlus(BigInt(3_200), range)).toEqual({
      feeUnits: BigInt(15_200),
      expectedCostUnits: BigInt(3_200),
    });
  });
  it("stays inside its range: held at the listed fee, raised to the floor", () => {
    expect(costPlus(BigInt(15_000), range).feeUnits).toBe(BigInt(20_000));
    expect(costPlus(BigInt(0), { ...range, marginUnits: BigInt(1) }).feeUnits).toBe(BigInt(12_000));
  });
  it("writes the working for the books, and never a negative margin", () => {
    const p = pricingOf({ feeUnits: "15200", expectedCostUnits: "3200" });
    expect(p.description).toBe("Priced this brief at 0.0152: expected costs 0.0032, margin 0.012");
    expect(p.record).toEqual({
      feeUnits: "15200",
      expectedCostUnits: "3200",
      marginUnits: "12000",
    });
    const loss = pricingOf({ feeUnits: "12000", expectedCostUnits: "13000" });
    expect(loss.record.marginUnits).toBe("0");
    expect(loss.description).toMatch(/margin none/);
  });
  it("costs a topic from its lookups at the cheapest supplier, and its model calls", async () => {
    const cost = await expectedCost("ETH and UNI today", {
      cheapest: async () => BigInt(1500),
      fallback: () => BigInt(2000),
      inferenceUnits: BigInt(1000),
    });
    expect(cost).toBe(BigInt(4000)); // two tokens at 1500 + 1000
    const none = await expectedCost("ETH today", {
      cheapest: async () => null,
      fallback: () => BigInt(2000),
      inferenceUnits: BigInt(1000),
    });
    expect(none).toBe(BigInt(3000));
  });
  it("judges its model calls from its own past jobs", () => {
    const line = (job: string, n: string, at: number) =>
      ({
        kind: "cost",
        category: "inference",
        job: `0x${job.repeat(64)}`,
        amountUnits: n,
        at,
      }) as BooksRecord;
    expect(typicalInference([])).toBe(DEFAULT_INFERENCE_UNITS);
    expect(typicalInference([line("1", "600", 1), line("1", "400", 2), line("2", "2000", 3)])).toBe(
      BigInt(1500),
    );
  });
});
