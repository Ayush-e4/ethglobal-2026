import { describe, expect, it } from "vitest";
import type { MarketAgent } from "../concierge/market";
import { INSTRUCTIONS } from "./instructions";
import { marketLines, marketNote } from "./market-note";

const agent = (o: Partial<MarketAgent>): MarketAgent =>
  ({
    name: "Uniswap Price",
    skill: "uniswap-price",
    kind: "lookup",
    feeUnits: "2000",
    title: "Live onchain price",
    description: "A live price from Uniswap v3",
    ...o,
  }) as MarketAgent;

describe("the market note", () => {
  it("says what each agent does, its price, and the tool that reaches it", () => {
    const text = marketLines([
      agent({}),
      agent({
        name: "Scout",
        skill: "research",
        kind: "booking",
        feeUnits: "20000",
        title: "A research brief",
      }),
    ]);
    expect(text).toContain(
      'Uniswap Price (answers at once for 0.002 USDC: ask_agent, skill "uniswap-price")',
    );
    expect(text).toContain(
      'Scout (does a job for 0.02 USDC in escrow: get_quotes then hire, skill "research")',
    );
  });

  it("is cached for a minute, and never fails a turn", async () => {
    let calls = 0;
    let t = 0;
    const note = marketNote(
      {
        agents: async () => {
          calls++;
          if (calls > 1) throw new Error("down");
          return [agent({})];
        },
      },
      () => t,
    );
    expect(await note()).toContain("Uniswap Price");
    t = 30_000;
    await note();
    expect(calls).toBe(1);
    t = 120_000;
    expect(await note()).toContain("Uniswap Price"); // the market is down: the last note stands
    expect(await marketNote(undefined)()).toBe("");
  });

  it("tells the assistant to check the market before searching the web", () => {
    expect(INSTRUCTIONS).toMatch(/Check the market first/);
    expect(INSTRUCTIONS).toMatch(/instead of web_search/);
  });
});
