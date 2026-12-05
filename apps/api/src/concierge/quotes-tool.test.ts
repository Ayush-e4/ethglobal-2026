import { describe, expect, it } from "vitest";
import type { AuctionOutcome } from "../market/auctions";
import type { Market, MarketAgent, MarketOffer } from "./market";
import { runTool } from "./tools";

const form = { type: "object" as const, properties: {}, required: [] };
const agentOf = (name: string, n: number, over: Partial<MarketAgent> = {}): MarketAgent => ({
  name,
  skill: "research",
  description: "Research",
  agent: `0x${n.toString(16).padStart(40, "0")}`,
  endpoint: "http://x",
  feeUnits: "10000",
  form,
  delivered: 5,
  disputes: 0,
  kind: "booking",
  ...over,
});
const offerOf = (a: MarketAgent, fee: string, over: Partial<MarketOffer> = {}): MarketOffer =>
  ({
    key: `0x${a.agent.slice(-2).repeat(32)}`,
    agent: a,
    title: `${a.name}'s brief`,
    summary: "A brief",
    feeUnits: fee,
    ...over,
  }) as MarketOffer;

const quill = agentOf("Quill", 1);
const scout = agentOf("Scout", 2);
const fake = agentOf("Fake", 3);
const bids = [
  offerOf(scout, "20000", { etaMinutes: 30 }),
  offerOf(quill, "15000"),
  offerOf(fake, "5000"),
];
const badge = (name: string, status: "verified" | "mismatch") => ({ name, status });
const ens = {
  badges: async () =>
    new Map([
      [quill.agent, badge("quill.shikigami.eth", "verified")],
      [scout.agent, badge("scout.shikigami.eth", "verified")],
      [fake.agent, badge("fake.shikigami.eth", "mismatch")],
    ]),
};

const run = async (input: Record<string, unknown> = {}, extra = {}) => {
  const saved: string[] = [];
  const recorded: AuctionOutcome[] = [];
  const asked: unknown[] = [];
  const deps = {
    market: {
      quotes: async (_s: string, i: unknown) => {
        asked.push(i);
        return {
          task: "t",
          offers: bids,
          problems: ["Ghost: had nothing for that."],
          asked: 4,
          declined: [{ agent: "Ghost", why: "had nothing for that." }],
        };
      },
    } as unknown as Market,
    ens,
    saveQuotes: async (_c: string, o: MarketOffer[]) => {
      saved.push(...o.map((x) => x.agent.name));
    },
    recordAuction: async (a: AuctionOutcome) => {
      recorded.push(a);
    },
    hire: async () => {
      throw new Error("never");
    },
    ...extra,
  } as never;
  const out = await runTool(deps, { user: { id: "u" } as never, chatId: "c" }, "get_quotes", {
    skill: "research",
    input: { topic: "a secret topic" },
    ...input,
  });
  return { out, saved, recorded, asked };
};

describe("get_quotes as an auction", () => {
  it("ranks the bids, explains each, and counts who was asked, who bid and who was left out", async () => {
    const { out } = await run();
    const body = JSON.parse(out.result);
    expect(body.auction).toMatchObject({ agentsAsked: 4, agentsBid: 3, bidsRanked: 2 });
    expect(body.auction.leftOut).toContain("Ghost: had nothing for that.");
    expect(body.auction.leftOut).toContain("Fake: its ENS name is not proven to be this agent");
    expect(body.bids.map((b: { agent: string }) => b.agent)).toEqual(["Quill", "Scout"]);
    expect(body.bids[0]).toMatchObject({
      rank: 1,
      total: "0.015 test USDC",
      agentEnsVerified: true,
    });
    expect(body.bids[1].reason).toMatch(/^Lost: 33% pricier/);
    expect(out.card).toMatchObject({
      type: "quotes",
      reason: expect.stringContaining("Quill: Cheapest"),
      auction: { asked: 4, agentsBid: 3 },
    });
    const card = out.card as { quotes: { bid?: { rank: number; winner: boolean } }[] };
    expect(card.quotes.map((q) => q.bid?.rank)).toEqual([1, 2]);
    expect(card.quotes[0]?.bid?.winner).toBe(true);
  });

  it("only the ranked bids can be hired from the chat: a name that fails ENS is not saved", async () => {
    const { saved } = await run();
    expect(saved).toEqual(["Quill", "Scout"]);
  });

  it("makes the outcome public, without the job or who asked", async () => {
    const { recorded } = await run();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      kind: "quote",
      skill: "research",
      asked: 4,
      bids: 3,
      winner: { name: "Quill", totalUnits: 15000n },
    });
    expect(
      JSON.stringify(recorded[0], (_k, v) => (typeof v === "bigint" ? String(v) : v)),
    ).not.toContain("secret");
    expect(recorded[0]?.commitment).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("the person's limit leaves out dearer bids", async () => {
    const { out, recorded } = await run({ maxPriceUsd: 0.016 });
    const body = JSON.parse(out.result);
    expect(body.bids.map((b: { agent: string }) => b.agent)).toEqual(["Quill"]);
    expect(body.auction.priceLimit).toBe("0.016 test USDC");
    expect(body.auction.leftOut).toContain("Scout: above your price limit");
    expect(recorded[0]?.winner.name).toBe("Quill");
  });

  it("when nothing is within the limit, says what the cheapest was and records nothing", async () => {
    const { out, recorded, saved } = await run({ maxPriceUsd: 0.001 });
    expect(out.result).toMatch(
      /^No bids within 0.001 test USDC\. The cheapest bid was 0.015 test USDC/,
    );
    expect(recorded).toHaveLength(0);
    expect(saved).toHaveLength(0);
  });

  it("works without ENS or an auction recorder", async () => {
    const { out } = await run({}, { ens: undefined, recordAuction: undefined });
    expect(JSON.parse(out.result).bids[0].agent).toBe("Fake");
  });

  it("a failing recorder never holds the person up", async () => {
    const { out } = await run(
      {},
      {
        recordAuction: async () => {
          throw new Error("db down");
        },
      },
    );
    expect(out.card).toMatchObject({ type: "quotes" });
  });
});
