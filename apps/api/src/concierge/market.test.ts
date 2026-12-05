import { signOffer } from "@app/records";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  type MarketAgent,
  type MarketOffer,
  marketOf,
  matchScore,
  rankAgents,
  rankOffers,
  ratingScore,
  track,
} from "./market";

const offer = (title: string, amount: number | null, feeUnits = "20000") =>
  ({
    key: `0x${"ab".repeat(32)}`,
    title,
    summary: title,
    feeUnits,
    price: amount === null ? undefined : { amount, currency: "INR" },
    agent: {} as MarketOffer["agent"],
  }) as MarketOffer;

describe("rankOffers", () => {
  it("cheapest first, then the lower fee; offers without a price last", () => {
    const ranked = rankOffers([
      offer("no price", null),
      offer("dear", 15000),
      offer("cheap, dearer fee", 9000, "30000"),
      offer("cheap", 9000, "10000"),
    ]);
    expect(ranked.map((o) => o.title)).toEqual(["cheap", "cheap, dearer fee", "dear", "no price"]);
  });
});

const agent = (name: string, over: Partial<MarketAgent> = {}): MarketAgent => ({
  name,
  skill: "hotels",
  description: "",
  agent: "0x00000000000000000000000000000000000000a1",
  endpoint: "http://x",
  feeUnits: "20000",
  kind: "booking",
  delivered: 0,
  ...over,
});

describe("finding agents by need", () => {
  it("matches the skill first, then the listing and how the agent works", () => {
    const stay = agent("StayWise", {
      title: "Book a room",
      service: { model: "Book it, done", promise: "Cheapest rooms" },
    });
    const guard = agent("PriceGuard", {
      service: { model: "Book and keep watching", promise: "I watch the price and rebook cheaper" },
    });
    const fly = agent("SkyHop", { skill: "flights", description: "Books flights" });
    const need = "a hotel room in Goa, and keep watching the price";
    expect(matchScore(stay, need)).toBeGreaterThan(matchScore(fly, need));
    expect(matchScore(guard, need)).toBeGreaterThan(matchScore(stay, need));
    expect(matchScore(fly, "cheap flights to Delhi")).toBeGreaterThan(0);
    expect(matchScore(stay, "cheap flights to Delhi")).toBe(0);
    // Filler words don't count: StayWise's "three to choose from" isn't a match for a flight.
    const chooser = agent("StayWise", {
      service: { model: "Book it, done", promise: "Three rooms to choose from" },
    });
    expect(matchScore(chooser, "book a flight from Mumbai to Goa")).toBe(0);
  });

  it("asks the most reliable agents first, then the cheaper", () => {
    const ranked = rankAgents([
      agent("new", { delivered: 0, feeUnits: "10000" }),
      agent("proven", { delivered: 12, feeUnits: "50000" }),
      agent("proven, cheaper", { delivered: 12, feeUnits: "20000" }),
    ]);
    expect(ranked.map((a) => a.name)).toEqual(["proven, cheaper", "proven", "new"]);
  });

  it("buyers' ratings come first, and one 5-star rating can't beat many good ones", () => {
    const ranked = rankAgents([
      agent("unrated, busy", { delivered: 30 }),
      agent("one rave", { rating: { average: 5, count: 1 } }),
      agent("loved by many", { rating: { average: 4.6, count: 10 } }),
      agent("panned", { delivered: 50, rating: { average: 1.5, count: 4 } }),
    ]);
    expect(ranked.map((a) => a.name)).toEqual([
      "loved by many",
      "one rave",
      "unrated, busy",
      "panned",
    ]);
    expect(ratingScore({ average: 5, count: 1 })).toBeCloseTo(3.67, 2);
    expect(ratingScore(undefined)).toBe(3);
  });

  it("reported problems count against an agent's record, three jobs each", () => {
    const ranked = rankAgents([
      agent("busy, often reported", { delivered: 10, disputes: 3 }),
      agent("steady", { delivered: 4 }),
    ]);
    expect(ranked.map((a) => a.name)).toEqual(["steady", "busy, often reported"]);
    expect(track(agent("x", { delivered: 10, disputes: 3 }))).toBe(1);
  });
});

describe("asking the market for quotes", () => {
  it("keeps only offers the agent's own key signed for this task", async () => {
    const honest = privateKeyToAccount(generatePrivateKey());
    const sloppy = privateKeyToAccount(generatePrivateKey());
    const row = (key: typeof honest, name: string) => ({
      agent: {
        address: key.address.toLowerCase(),
        name,
        skill: "hotels",
        title: "Book a room",
        description: "",
        endpoint: `https://${name.toLowerCase()}.example`,
        hederaAccount: "0.0.1",
        erc8004Id: null,
        feeUnits: 20_000n,
        kind: "booking" as const,
        form: { type: "object" as const, properties: {}, required: [] },
        service: null,
        guest: [],
        listingId: "x",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      hcsSeq: null,
      hcsTx: null,
    });
    const none = async () => new Map();
    const reads = {
      agents: async () => [row(honest, "Honest"), row(sloppy, "Sloppy")],
      delivered: none,
      ratings: none,
      disputes: none,
    };
    const fetchImpl = (async (url: URL) => {
      const task = url.searchParams.get("task") ?? "";
      const honestOne = url.host.startsWith("honest");
      const offer = {
        key: `0x${(honestOne ? "aa" : "bb").repeat(32)}`,
        title: "Room",
        summary: "Room · Goa",
        feeUnits: "20000",
        expiresAt: Math.floor(Date.now() / 1000) + 600,
      };
      // Sloppy signs another task's terms: not a commitment to this one.
      const sig = await signOffer(honestOne ? honest : sloppy, offer, honestOne ? task : "t-old");
      return Response.json({ offers: [{ ...offer, sig }] });
    }) as unknown as typeof fetch;
    const r = await marketOf(reads as never, fetchImpl).quotes("hotels", {});
    expect(r.offers.map((o) => o.agent.name)).toEqual(["Honest"]);
    expect(r.problems).toEqual(["Sloppy's offers weren't signed by its key, so they're left out."]);
    // The auction's counts: both agents were asked; one's bid was dropped, and why.
    expect(r.asked).toBe(2);
    expect(r.declined).toEqual([
      { agent: "Sloppy", why: "its offers weren't signed by its key, so they're left out." },
    ]);
  });
});

describe("a web address in the need", () => {
  it("matches the agent that works on websites", async () => {
    const { matchScore } = await import("./market");
    const web = { skill: "browse", name: "Browse", description: "Does tasks on websites" };
    const brief = { skill: "research", name: "Scout", description: "A research brief on tokens" };
    const need = "open https://www.iana.org/help/example-domains and tell me what they are for";
    // biome-ignore lint/suspicious/noExplicitAny: a partial agent is enough for the score
    expect(matchScore(web as any, need)).toBeGreaterThan(matchScore(brief as any, need));
  });
});
