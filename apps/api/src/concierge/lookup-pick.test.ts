import { describe, expect, it } from "vitest";
import type { AuctionOutcome } from "../market/auctions";
import type { Market, MarketAgent } from "./market";
import { runTool } from "./tools";

const form = {
  type: "object" as const,
  properties: { pair: { type: "string" as const } },
  required: ["pair"],
};
const lookup = (name: string, n: number, fee: string, over: Partial<MarketAgent> = {}) =>
  ({
    name,
    skill: "uniswap-price",
    description: "Prices",
    agent: `0x${n.toString(16).padStart(40, "0")}`,
    endpoint: "http://x",
    feeUnits: fee,
    form,
    delivered: 10,
    disputes: 0,
    kind: "lookup",
    ...over,
  }) as MarketAgent;

const cheap = lookup("Uniswap Price", 1, "1000");
const dear = lookup("Pool Peek", 2, "2000");
const fake = lookup("Impostor", 3, "100");
const badges = new Map([
  [cheap.agent, { name: "uniswap-price.shikigami.eth", status: "verified" as const }],
  [dear.agent, { name: "poolpeek.shikigami.eth", status: "verified" as const }],
  [fake.agent, { name: "impostor.shikigami.eth", status: "mismatch" as const }],
]);

const setup = (agents: MarketAgent[]) => {
  const asked: string[] = [];
  const recorded: AuctionOutcome[] = [];
  const deps = {
    market: { agents: async () => agents } as unknown as Market,
    ens: { badges: async () => badges, sealing: async () => ({ status: "none" }) },
    saveQuotes: async () => {},
    recordAuction: async (a: AuctionOutcome) => {
      recorded.push(a);
    },
    hire: async () => {
      throw new Error("no");
    },
    ask: async (_u: unknown, _c: string, a: MarketAgent) => {
      asked.push(a.name);
      return {
        answer: { title: "ETH/USDC 3,000", lines: [], source: "Uniswap v3" },
        payTx: "0.0.9@1.2",
        feeUnits: BigInt(a.feeUnits),
      };
    },
  } as never;
  const ask = (args: Record<string, unknown> = {}) =>
    runTool(deps, { user: { id: "u" } as never, chatId: "c" }, "ask_agent", {
      skill: "uniswap-price",
      input: { pair: "ETH/USDC" },
      ...args,
    });
  return { ask, asked, recorded };
};

describe("ask_agent picks among lookup agents", () => {
  it("asks the best by fee per answer, record and trust, and says why on the card", async () => {
    const { ask, asked, recorded } = setup([dear, cheap, fake]);
    const out = await ask();
    expect(asked).toEqual(["Uniswap Price"]);
    expect(out.card).toMatchObject({
      type: "answer",
      agentName: "Uniswap Price",
      choice: {
        why: "Cheapest with a clean record.",
        considered: 2,
        others: [
          {
            agent: "Pool Peek",
            feeUnits: "2000",
            why: expect.stringMatching(/^Lost: 100% pricier/),
          },
        ],
      },
    });
    expect(out.result).toContain("chosen from 2 lookup agents");
    expect(recorded).toMatchObject([{ kind: "lookup", skill: "uniswap-price", asked: 2, bids: 2 }]);
    expect(recorded[0]?.winner.name).toBe("Uniswap Price");
  });

  it("a long record can beat a lower fee", async () => {
    const { ask, asked } = setup([
      lookup("Newcomer", 4, "900", { delivered: 0 }),
      lookup("Veteran", 5, "1000", { delivered: 80 }),
    ]);
    await ask();
    expect(asked).toEqual(["Veteran"]);
  });

  it("an agent whose ENS name is not proven is never asked, even when it is the cheapest", async () => {
    const { ask, asked } = setup([fake, dear]);
    await ask();
    expect(asked).toEqual(["Pool Peek"]);
  });

  it("naming an agent overrides the ranking (by name or by ENS name), and is not an auction", async () => {
    const a = setup([cheap, dear]);
    const out = await a.ask({ agent: "pool peek" });
    expect(a.asked).toEqual(["Pool Peek"]);
    expect(out.card).toMatchObject({ choice: { named: true, why: "You asked for Pool Peek." } });
    expect(a.recorded).toHaveLength(0);
    const b = setup([cheap, dear]);
    await b.ask({ agent: "poolpeek.shikigami.eth" });
    expect(b.asked).toEqual(["Pool Peek"]);
  });

  it("naming an agent that does not serve the skill says who does, and charges nothing", async () => {
    const { ask, asked } = setup([cheap, dear]);
    const out = await ask({ agent: "Nobody" });
    expect(out.result).toMatch(/No lookup agent named "Nobody".*Uniswap Price, Pool Peek/);
    expect(asked).toEqual([]);
  });

  it("naming an impostor does not get it paid", async () => {
    const { ask, asked } = setup([cheap, fake]);
    const out = await ask({ agent: "Impostor" });
    expect(out.result).toMatch(/can be asked: its ENS name is not proven/);
    expect(asked).toEqual([]);
  });

  it("one agent for the skill: no auction, and the card says so", async () => {
    const { ask, recorded } = setup([cheap]);
    const out = await ask();
    expect(out.card).toMatchObject({
      choice: { why: "The only agent that answers this.", considered: 1 },
    });
    expect(recorded).toHaveLength(0);
  });
});
