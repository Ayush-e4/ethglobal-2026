import type { Auction } from "@app/shared";
import { describe, expect, it } from "vitest";
import { auctionHeadline, auctionSub, etaText, partsText, recordText, testUsdc } from "./bids";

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
