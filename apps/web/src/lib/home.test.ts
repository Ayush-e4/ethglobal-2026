import type { LiveRecord } from "@app/shared";
import { describe, expect, it } from "vitest";
import type { MarketAgentView } from "./api";
import { booksRows, feedItems, groupStalls, recordLine, shortName, testMoney } from "./home";

const agent = (over: Partial<MarketAgentView>): MarketAgentView => ({
  address: "0xabc",
  name: "Agent",
  skill: "research",
  title: null,
  description: "",
  feeUnits: "20000",
  service: null,
  delivered: 0,
  disputes: 0,
  rating: null,
  kind: "booking",
  guestFields: [],
  review: null,
  ens: null,
  ...over,
});

describe("groupStalls", () => {
  it("puts rivals in one stall, busiest first, in the walking order", () => {
    const { stalls, others } = groupStalls([
      agent({ name: "Bank Check", skill: "bank-check", kind: "lookup", feeUnits: "1000" }),
      agent({ name: "Quill", skill: "research", delivered: 0 }),
      agent({
        name: "Scout",
        skill: "research",
        delivered: 11,
        ens: { name: "s.eth", status: "verified" },
      }),
      agent({ name: "StayWise", skill: "hotels" }),
      agent({ name: "Uniswap TWAP", skill: "uniswap-price", kind: "lookup", feeUnits: "1500" }),
    ]);
    expect(stalls.map((s) => s.name)).toEqual(["Research", "Token prices", "Checks"]);
    expect(stalls[0]?.agents.map((a) => a.name)).toEqual(["Scout", "Quill"]);
    expect(stalls[0]?.agents[0]).toMatchObject({ price: "0.02", verified: true, initials: "Sc" });
    expect(stalls[1]?.agents[0]).toMatchObject({ price: "0.0015", initials: "Ut" });
    expect(others).toEqual(["StayWise"]);
  });

  it("leaves suspended agents out and gives no empty stalls", () => {
    const suspended = agent({
      name: "Gone",
      skill: "browse",
      review: {
        status: "suspended",
        operator: "agentnet",
        checks: [],
        note: null,
        checkedAt: "",
        record: null,
      },
    });
    expect(groupStalls([suspended])).toEqual({ stalls: [], others: [] });
  });
});

describe("words", () => {
  it("shortens names for avatars", () => {
    expect(shortName("Scout")).toBe("Sc");
    expect(shortName("Uniswap Price")).toBe("Up");
    expect(shortName("Bank Check")).toBe("Bc");
  });
  it("says an agent's record", () => {
    expect(recordLine({ delivered: 0, disputes: 0, kind: "booking" })).toBe("New on the market");
    expect(recordLine({ delivered: 17, disputes: 0, kind: "lookup" })).toBe(
      "17 answered · 0 problems",
    );
    expect(recordLine({ delivered: 8, disputes: 1, kind: "booking" })).toBe(
      "8 delivered · 1 problem",
    );
  });
  it("calls testnet money test USDC, once", () => {
    expect(testMoney("0.10 USDC held")).toBe("0.10 test USDC held");
    expect(testMoney("0.10 test USDC")).toBe("0.10 test USDC");
  });
});

describe("feedItems", () => {
  const rec = (over: Partial<LiveRecord>): LiveRecord => ({
    id: "r",
    at: "2026-12-06T10:00:00Z",
    kind: "hire",
    label: "Browse was hired: 0.10 USDC held in escrow",
    proofs: [],
    ...over,
  });
  it("keeps the newest, skips reviews, and names each one's proof", () => {
    const items = feedItems(
      [
        rec({ id: "1", kind: "review", label: "Reviewed" }),
        rec({ id: "2" }),
        rec({
          id: "3",
          kind: "subhire",
          label: "Scout hired Uniswap TWAP",
          agent: { name: "Scout" },
        }),
        rec({ id: "4", kind: "payout" }),
      ],
      2,
    );
    expect(items).toEqual([
      {
        id: "2",
        text: "Browse was hired: 0.10 test USDC held in escrow",
        proof: "In escrow",
        at: "2026-12-06T10:00:00Z",
      },
      {
        id: "3",
        text: "Scout hired Uniswap TWAP",
        proof: "On Scout's books",
        at: "2026-12-06T10:00:00Z",
      },
    ]);
  });
});

describe("booksRows", () => {
  it("lists money in, each cost and the margin, skipping empty costs", () => {
    const rows = booksRows({
      revenueUnits: "153727",
      costUnits: "26118",
      marginUnits: "127609",
      marginPercent: 83,
      costByCategory: { agent: "23500", inference: "2618", refund: "0" },
      hires: 8,
      jobs: [],
    });
    expect(rows.map((r) => r.amount)).toEqual(["+ 0.1537", "− 0.0235", "− 0.0026", "0.1276"]);
    expect(rows.at(-1)).toMatchObject({ text: "Margin kept (83%)", tone: "kept" });
  });
});
