import type { Auction, Bid } from "@app/shared";
import { describe, expect, it } from "vitest";
import {
  auctionHeadline,
  auctionSub,
  bidTag,
  etaText,
  partsText,
  recordText,
  testUsdc,
} from "./bids";

const auction = (over: Partial<Auction> = {}): Auction => ({
  asked: 5,
  agentsBid: 3,
  left: [],
  ...over,
});

describe("bids card helpers", () => {
  it("shows test USDC without noise", () => {
    expect(testUsdc("15000")).toBe("0.015");
    expect(testUsdc("1000")).toBe("0.001");
    expect(testUsdc("1250000")).toBe("1.25");
    expect(testUsdc("0")).toBe("0");
  });

  it("says a delivery time in plain words", () => {
    expect(etaText(undefined)).toBeNull();
    expect(etaText(30)).toBe("30 min");
    expect(etaText(60)).toBe("1 hour");
    expect(etaText(150)).toBe("2 hours 30 min");
  });

  it("says a record in plain words", () => {
    expect(recordText({ delivered: 0, problems: 0 })).toBe("No jobs delivered yet");
    expect(recordText({ delivered: 1, problems: 0 })).toBe("1 job delivered, none reported");
    expect(recordText({ delivered: 12, problems: 2 })).toBe("12 jobs delivered, 2 reported");
  });

  it("heads the auction, and counts who was asked and left out", () => {
    expect(auctionHeadline(auction(), "research")).toBe("3 agents bid for a research job");
    expect(auctionHeadline(auction({ agentsBid: 1 }), "research")).toBe(
      "1 agent bid for a research job",
    );
    expect(auctionSub(auction(), 3)).toBe("5 asked");
    expect(
      auctionSub(
        auction({ left: [{ agent: "X", why: "above your price limit" }], maxPriceUnits: "20000" }),
        2,
      ),
    ).toBe("5 asked · 1 left out · your limit 0.02 test USDC");
    expect(auctionSub(auction({ agentsBid: 8 }), 6)).toBe("5 asked · 6 shown");
  });

  it("lists the score's parts", () => {
    expect(partsText({ price: 40, record: 22.1, time: 5, trust: 20 })).toBe(
      "Price 40/40 · record 22.1/30 · delivery time 5/10 · trust 20/20",
    );
  });
});

const bid = (over: Partial<Bid> = {}): { bid: Bid } => ({
  bid: {
    rank: 1,
    score: 80,
    winner: false,
    reason: "",
    totalUnits: "10000",
    parts: { price: 40, record: 15, time: 5, trust: 20 },
    record: { delivered: 0, problems: 0 },
    ...over,
  },
});

describe("bid tags, in plain words", () => {
  it("tags the winner Cheapest, Best value, or Best pick when it's the only bid", () => {
    const win = bid({ winner: true, totalUnits: "10000" });
    const other = bid({ rank: 2, totalUnits: "14000", record: { delivered: 15, problems: 0 } });
    expect(bidTag(win, [win, other])).toBe("Cheapest");
    expect(bidTag(other, [win, other])).toBe("Most experienced");
    const pricey = bid({ winner: true, totalUnits: "20000" });
    expect(bidTag(pricey, [pricey, bid({ rank: 2 })])).toBe("Best value");
    expect(bidTag(win, [win])).toBe("Best pick");
  });

  it("tags another bid only for what it is best at alone", () => {
    const win = bid({ winner: true, totalUnits: "20000", record: { delivered: 9, problems: 0 } });
    const cheap = bid({ rank: 2, totalUnits: "10000" });
    expect(bidTag(cheap, [win, cheap])).toBe("Cheapest");
    const fast = bid({ rank: 2, totalUnits: "20000", etaMinutes: 10 });
    const slow = bid({ rank: 3, totalUnits: "20000", etaMinutes: 60 });
    expect(bidTag(fast, [win, fast, slow])).toBe("Fastest");
    expect(bidTag(slow, [win, fast, slow])).toBeNull();
  });
});
