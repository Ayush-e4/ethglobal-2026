import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import type { Market, MarketAgent } from "../concierge/market";
import { testDb } from "../test/db";
import { fakeTopic } from "../test/topic";
import { agentReviewService } from "./reviews";
import { marketRoutes } from "./routes";

const AGENT = privateKeyToAccount(generatePrivateKey()).address;
const agent: MarketAgent = {
  name: "Testy",
  skill: "flights",
  description: "Test agent",
  agent: AGENT,
  endpoint: "https://agent.example",
  feeUnits: "30000",
  kind: "booking",
  delivered: 4,
  disputes: 0,
};

describe("agents by ENS name", () => {
  it("the agent page and /market/ens/:name take a name, and show the verified badge", async () => {
    const db = await testDb();
    const market = { all: async () => [agent], agents: async () => [agent] } as unknown as Market;
    const reviews = agentReviewService(db, {
      market,
      pub: fakeTopic().pub,
      registryId: "0.0.11329685",
      house: new Set(),
      allowLocalHttp: false,
    });
    const named = { ...agent, ens: "testy.shikigami.eth" };
    const verification = {
      status: "verified" as const,
      name: named.ens,
      signer: AGENT,
      agentId: "157",
      checks: [
        {
          id: "key" as const,
          ok: true,
          required: true,
          note: "its Hedera address is the agent's signing key",
        },
      ],
      reason: null,
    };
    const ens = {
      find: async (ref: string) => (ref === named.ens || ref === AGENT ? named : null),
      profile: async (ref: string) =>
        ref === named.ens || ref === AGENT
          ? {
              agent: named,
              verification,
              badge: { name: named.ens, status: "verified" as const },
              records: null,
            }
          : null,
      badges: async () =>
        new Map([[AGENT.toLowerCase(), { name: named.ens, status: "verified" as const }]]),
    };
    const app = marketRoutes(db, {
      market: { ...market, all: async () => [named] } as unknown as Market,
      reviews,
      ens: ens as never,
    });
    const byName = await (await app.request(`/market/agents/${named.ens}`)).json();
    expect(byName).toMatchObject({
      address: AGENT,
      ens: { name: named.ens, status: "verified" },
      ensDetail: { status: "verified", agentId: "157" },
    });
    const profile = await (await app.request(`/market/ens/${named.ens}`)).json();
    expect(profile).toMatchObject({ address: AGENT, name: named.ens, status: "verified" });
    expect((await app.request("/market/ens/nobody.shikigami.eth")).status).toBe(404);
    expect((await app.request("/market/agents/nobody.shikigami.eth")).status).toBe(404);
    const list = (await (await app.request("/market/agents")).json()) as unknown[];
    expect(list[0]).toMatchObject({ ens: { name: named.ens, status: "verified" } });
  });
});
