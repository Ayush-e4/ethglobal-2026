import { describe, expect, it } from "vitest";
import { termsProblem } from "./terms";

const NOW = 1_000_000;
const offered = { undoSeconds: 60, deliverWithinSeconds: 1800, reviewSeconds: 900 };
const ok = {
  startsAt: BigInt(NOW + 60),
  deliverBy: BigInt(NOW + 60 + 1800),
  reviewSeconds: 900,
};
const check = (e: Partial<typeof ok>, o = offered, lookup = false) =>
  termsProblem({ ...ok, ...e }, o, { nowSeconds: NOW, lookup });

describe("escrow terms against what the agent offered", () => {
  it("accepts the offered terms", () => expect(check({})).toBeNull());

  it("accepts a little clock slack and a longer delivery window", () => {
    expect(check({ startsAt: BigInt(NOW + 80), deliverBy: BigInt(NOW + 80 + 1800) })).toBeNull();
    expect(check({ deliverBy: BigInt(NOW + 60 + 1800 + 86_400) })).toBeNull();
    expect(check({ deliverBy: BigInt(NOW + 60 + 1800 - 3) })).toBeNull();
  });

  it("refuses an undo window longer than offered", () => {
    expect(check({ startsAt: BigInt(NOW + 3600) })).toMatch(/undo window/);
  });

  it("refuses a delivery window shorter than offered (deliverBy just after startsAt)", () => {
    expect(check({ deliverBy: ok.startsAt + 1n })).toMatch(/delivery window/);
    expect(check({ deliverBy: ok.startsAt + 1600n })).toMatch(/delivery window/);
  });

  it("accepts an honest escrow whose window is short by the time it took to settle", () => {
    // the buyer signed deliverBy from its clock; Hedera set startsAt ~60 s later
    expect(check({ deliverBy: ok.startsAt + 1800n - 60n })).toBeNull();
  });

  it("refuses a shorter review, and an absurdly longer one", () => {
    expect(check({ reviewSeconds: 0 })).toMatch(/review window shorter/);
    expect(check({ reviewSeconds: 899 })).toMatch(/review window shorter/);
    expect(check({ reviewSeconds: 900 * 4 })).toBeNull();
    expect(check({ reviewSeconds: 900 * 4 + 1 })).toMatch(/longer than allowed/);
  });

  it("for a lookup, takes no undo window at all", () => {
    const l = { undoSeconds: 0, deliverWithinSeconds: 600, reviewSeconds: 300 };
    const e = { startsAt: BigInt(NOW), deliverBy: BigInt(NOW + 600), reviewSeconds: 300 };
    expect(check(e, l, true)).toBeNull();
    expect(check({ ...e, startsAt: BigInt(NOW - 100) }, l, true)).toBeNull();
    expect(
      check({ ...e, startsAt: BigInt(NOW + 3600), deliverBy: BigInt(NOW + 4200) }, l, true),
    ).toMatch(/undo/);
    expect(check({ ...e, startsAt: BigInt(NOW + 11) }, l, true)).toMatch(/undo/);
  });
});
