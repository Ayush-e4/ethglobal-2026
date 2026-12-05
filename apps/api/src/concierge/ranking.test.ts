import { describe, expect, it } from "vitest";
import { type BidInput, rankBids } from "./ranking";

const bid = (name: string, over: Partial<BidInput> = {}): BidInput => ({
  key: `0x${name}`,
  agent: name,
  address: `0x${name}`,
  feeUnits: 10_000n,
  delivered: 5,
  problems: 0,
  ens: "verified",
  reviewed: true,
  seal: "verified",
  ...over,
});
const names = (r: ReturnType<typeof rankBids>) => r.map((x) => x.agent);

describe("ranking bids", () => {
  it("the cheapest with the same record wins, and says so", () => {
    const r = rankBids([bid("Dear", { feeUnits: 14_000n }), bid("Quill", { feeUnits: 10_000n })]);
    expect(names(r)).toEqual(["Quill", "Dear"]);
    expect(r[0]).toMatchObject({ rank: 1, winner: true, reason: "Cheapest with a clean record." });
    expect(r[1]?.reason).toBe("Lost: 40% pricier, same record.");
    expect(r[1]?.winner).toBe(false);
  });

  it("scores add up from four parts out of 100", () => {
    const [w] = rankBids([bid("Quill")]);
    expect(w?.parts).toEqual({ price: 40, record: 22.1, time: 5, trust: 20 });
    expect(w?.score).toBe(87.1);
    expect(w?.reason).toBe("The only bid.");
  });

  it("a better record can beat a lower price", () => {
    const r = rankBids([
      bid("Cheap", { feeUnits: 10_000n, delivered: 0, ens: "none", seal: "none" }),
      bid("Solid", { feeUnits: 11_000n, delivered: 20, rating: { average: 5, count: 8 } }),
    ]);
    expect(names(r)).toEqual(["Solid", "Cheap"]);
    expect(r[0]?.reason).toMatch(/^Best value despite costing 10% more/);
    expect(r[1]?.reason).toMatch(/weaker record/);
    expect(r[1]?.reason).toMatch(/name not verified/);
  });

  it("reported problems count against a record", () => {
    const r = rankBids([bid("Clean"), bid("Messy", { delivered: 5, problems: 2 })]);
    expect(names(r)).toEqual(["Clean", "Messy"]);
    expect(r[1]?.parts?.record).toBeLessThan(r[0]?.parts?.record ?? 0);
  });

  it("a price in escrow counts with the fee", () => {
    const r = rankBids([
      bid("Big", { feeUnits: 1_000n, priceUnits: 50_000n }),
      bid("Small", { feeUnits: 5_000n, priceUnits: 20_000n }),
    ]);
    expect(names(r)).toEqual(["Small", "Big"]);
    expect(r[1]?.totalUnits).toBe(51_000n);
  });

  it("the faster promise scores better; silence is middling", () => {
    const r = rankBids([
      bid("Slow", { etaMinutes: 60 }),
      bid("Fast", { etaMinutes: 20 }),
      bid("Quiet"),
    ]);
    const time = (n: string) => r.find((x) => x.agent === n)?.parts?.time;
    expect(time("Fast")).toBe(10);
    expect(time("Slow")).toBeCloseTo(3.3, 1);
    expect(time("Quiet")).toBe(5);
    expect(r[0]?.agent).toBe("Fast");
  });

  it("hard gates leave a bid out, last, with the reason", () => {
    const r = rankBids([
      bid("Fake", { feeUnits: 1_000n, ens: "mismatch" }),
      bid("Unreviewed", { reviewed: false }),
      bid("BadSeal", { seal: "mismatch" }),
      bid("Fine"),
    ]);
    expect(names(r)).toEqual(["Fine", "Fake", "Unreviewed", "BadSeal"]);
    expect(r[1]).toMatchObject({ rank: null, score: null, winner: false });
    expect(r[1]?.reason).toBe("Left out: its ENS name is not proven to be this agent.");
    expect(r[0]?.reason).toBe("The only bid.");
  });

  it("a verified name and sealing key add trust; an unverified key does not", () => {
    const r = rankBids([
      bid("Plain", { ens: "none", seal: "none" }),
      bid("Unsure", { ens: "none", seal: "unverified" }),
      bid("Proven"),
    ]);
    const trust = (n: string) => r.find((x) => x.agent === n)?.parts?.trust;
    expect([trust("Plain"), trust("Unsure"), trust("Proven")]).toEqual([4, 0, 20]);
  });

  it("the buyer's limit leaves out bids above it (fee plus escrowed price)", () => {
    const r = rankBids(
      [bid("Cheap", { feeUnits: 5_000n }), bid("Dear", { feeUnits: 5_000n, priceUnits: 30_000n })],
      20_000n,
    );
    expect(names(r)).toEqual(["Cheap", "Dear"]);
    expect(r[1]).toMatchObject({ rank: null, left: "above your price limit" });
    expect(r[1]?.reason).toBe("Left out: above your price limit.");
  });

  it("when every bid is left out there is no winner", () => {
    const r = rankBids([bid("A")], 1n);
    expect(r.every((x) => !x.winner && x.rank === null)).toBe(true);
  });

  it("ties go to the lower price, then the longer record, then the name: always the same order", () => {
    const a = bid("A", { feeUnits: 10_000n });
    const b = bid("B", { feeUnits: 10_000n });
    expect(names(rankBids([b, a]))).toEqual(["A", "B"]);
    expect(names(rankBids([a, b]))).toEqual(["A", "B"]);
    const more = bid("More", { delivered: 6 });
    const less = bid("Less", { delivered: 5 });
    expect(names(rankBids([less, more]))).toEqual(["More", "Less"]);
  });

  it("one 5-star rating cannot top a long record", () => {
    const r = rankBids([
      bid("Lucky", { delivered: 1, rating: { average: 5, count: 1 } }),
      bid("Proven", { delivered: 30, rating: { average: 4.4, count: 20 } }),
    ]);
    expect(r[0]?.agent).toBe("Proven");
  });

  it("a loser that is cheaper says so", () => {
    const r = rankBids([
      bid("Cheap", { feeUnits: 8_000n, delivered: 0, problems: 0 }),
      bid("Solid", { feeUnits: 9_000n, delivered: 30 }),
    ]);
    expect(r[0]?.agent).toBe("Solid");
    expect(r[1]?.reason).toMatch(/^Lost: 11% cheaper, weaker record/);
  });
});
