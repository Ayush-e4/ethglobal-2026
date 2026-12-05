import { describe, expect, it } from "vitest";
import { type BooksLine, cumulative, usd } from "./books";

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
