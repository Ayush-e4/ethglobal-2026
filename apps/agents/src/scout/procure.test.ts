import { describe, expect, it } from "vitest";
import { type Candidate, procure, usdc } from "./procure";

const cand = (name: string, price: number, over: Partial<Candidate> = {}): Candidate => ({
  hire: {
    skill: "uniswap-price",
    name,
    endpoint: `http://${name}`,
    accountId: "0.0.1",
    feeUnits: BigInt(price),
  },
  address: `0x${name.length.toString(16).padStart(40, "0")}`,
  verdict: { ok: true, reason: "approved" },
  record: { delivered: 10, disputes: 0, rating: { average: 4.5, count: 6 } },
  ...over,
});

describe("procure", () => {
  it("takes the cheapest agent with a clean record, and says what it saved", () => {
    const p = procure("uniswap-price", [cand("Uniswap Price", 2000), cand("Uniswap TWAP", 1500)]);
    expect(p.chosen?.hire.name).toBe("Uniswap TWAP");
    expect(p.savedUnits).toBe(BigInt(500));
    expect(p.summary).toBe(
      "Asked 2 agents for uniswap-price: Uniswap Price 0.002, Uniswap TWAP 0.0015. Chose Uniswap TWAP: cheapest with a clean record. Saved 0.0005.",
    );
  });

  it("drops an agent that fails its checks, however cheap", () => {
    const bad = cand("Cheap", 500, {
      verdict: { ok: false, reason: "the market's review says suspended" },
    });
    const p = procure("uniswap-price", [bad, cand("Uniswap Price", 2000)]);
    expect(p.chosen?.hire.name).toBe("Uniswap Price");
    expect(p.asked[0]).toMatchObject({
      eligible: false,
      note: "the market's review says suspended",
    });
    expect(p.savedUnits).toBe(BigInt(0)); // only one agent was eligible
    expect(p.summary).toMatch(/the only one that passed its checks/);
  });

  it("drops a record below the bar: many problems, or a low rating", () => {
    const problems = cand("A", 100, { record: { delivered: 10, disputes: 3, rating: null } });
    const rated = cand("B", 100, {
      record: { delivered: 10, disputes: 0, rating: { average: 2.9, count: 5 } },
    });
    const fine = cand("C", 900);
    expect(procure("s", [problems, rated, fine]).chosen?.hire.name).toBe("C");
    // too few ratings to judge: not held against it
    const few = cand("D", 100, {
      record: { delivered: 1, disputes: 0, rating: { average: 1, count: 1 } },
    });
    expect(procure("s", [few, fine]).chosen?.hire.name).toBe("D");
  });

  it("refuses a price over Scout's limit, or none", () => {
    const dear = cand("Dear", 50_000);
    const free = cand("Free", 0);
    const p = procure("s", [dear, free, cand("Fair", 2000)]);
    expect(p.chosen?.hire.name).toBe("Fair");
    expect(p.asked.map((a) => a.note)).toEqual([
      "over Scout's limit for one lookup",
      "no price",
      undefined,
    ]);
  });

  it("breaks a tie with the better record, then the name", () => {
    const worse = cand("Aaa", 1000, { record: { delivered: 10, disputes: 1, rating: null } });
    const better = cand("Zzz", 1000, {
      record: { delivered: 10, disputes: 0, rating: { average: 4, count: 4 } },
    });
    const p = procure("s", [worse, better]);
    expect(p.chosen?.hire.name).toBe("Zzz");
    expect(p.summary).toMatch(/same price, better record/);
    const same = procure("s", [cand("Bb", 1000), cand("Aa", 1000)]);
    expect(same.chosen?.hire.name).toBe("Aa");
  });

  it("says so when nobody can be hired", () => {
    const p = procure("s", [cand("X", 1, { verdict: { ok: false, reason: "not reviewed" } })]);
    expect(p.chosen).toBeNull();
    expect(p.summary).toMatch(/None could be hired: X not reviewed/);
  });

  it("writes USDC without trailing zeros", () => {
    expect([
      usdc(BigInt(20_000)),
      usdc(BigInt(1500)),
      usdc(BigInt(0)),
      usdc(BigInt(1_000_000)),
    ]).toEqual(["0.02", "0.0015", "0.0", "1.0"]);
  });
});
