import { describe, expect, it } from "vitest";
import { type BooksLine, type BuyingView, cumulative, marginPerJob, usd } from "./books";

const line = (kind: BooksLine["kind"], at: number, amountUnits: string): BooksLine => ({
  id: `${kind}-${at}`,
  kind,
  category: "agent",
  job: null,
  escrow: null,
  at,
  amountUnits,
  description: "",
  counterparty: null,
  payment: null,
  hcs: { seq: 1, hashscan: "" },
});

describe("cumulative", () => {
  it("runs revenue and cost over time, oldest first, newest-first input or not", () => {
    const pts = cumulative([
      line("cost", 30, "500"),
      line("decision", 25, "0"),
      line("revenue", 20, "20000"),
      line("cost", 10, "2000"),
    ]);
    expect(pts).toEqual([
      { at: 10, revenue: 0, cost: 2000 },
      { at: 20, revenue: 20000, cost: 2000 },
      { at: 30, revenue: 20000, cost: 2500 },
    ]);
  });
  it("a credit (a refund from an agent it paid) takes away from costs", () => {
    const pts = cumulative([line("cost", 1, "2000"), line("credit", 2, "2000")]);
    expect(pts.at(-1)).toEqual({ at: 2, revenue: 0, cost: 0 });
  });
});

describe("usd", () => {
  it("shows units as USDC to four places", () => {
    expect(usd("20000")).toBe("0.0200");
    expect(usd("-34")).toBe("−0.0000");
  });
});

describe("marginPerJob", () => {
  const job = (expected: string, actual?: string) => ({
    job: null,
    at: 1,
    feeUnits: "16000",
    expectedCostUnits: "4000",
    expectedMarginUnits: expected,
    actual: actual ? { revenueUnits: "16000", costUnits: "0", marginUnits: actual } : null,
  });
  const view = (pricedJobs: BuyingView["pricedJobs"]): BuyingView => ({
    decisions: [],
    decisionCount: 0,
    savedUnits: "0",
    pricedJobs,
  });
  it("is the real margin of the jobs it was paid for, else what it priced in, else nothing", () => {
    expect(
      marginPerJob(view([job("12000", "11000"), job("12000", "13000"), job("12000")])),
    ).toEqual({
      units: 12000,
      real: true,
    });
    expect(marginPerJob(view([job("12000"), job("10000")]))).toEqual({ units: 11000, real: false });
    expect(marginPerJob(view([]))).toBeNull();
  });
});
