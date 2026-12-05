import {
  type EnsReads,
  ensVerifier,
  interopAddress,
  type RegistryReads,
  registrationKey,
} from "@app/ens";
import { agentRegistry, ERC8004 } from "@app/erc8004";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { Market, MarketAgent } from "../concierge/market";
import type { ToolDeps } from "../concierge/tool-types";
import { runTool } from "../concierge/tools";
import { ensService } from "./service";

const key = privateKeyToAccount(generatePrivateKey()).address;
const NAME = "staywise.shikigami.eth";
const REG = interopAddress(ERC8004.chainId, ERC8004.identity);
const agent = (over: Partial<MarketAgent> = {}): MarketAgent => ({
  name: "StayWise",
  skill: "hotels",
  description: "Hotels",
  agent: key,
  endpoint: "https://staywise.example",
  feeUnits: "20000",
  kind: "booking",
  delivered: 3,
  ens: NAME,
  ...over,
});

/** ENS and Hedera as maps: no network. `cardFor` is the agent's card (its ERC-8004 id). */
function world(o: { addr?: string | null; down?: boolean; owner?: string; claim?: string } = {}) {
  const ens: EnsReads = {
    async text(_n, k) {
      if (o.down) throw new Error("rpc down");
      return k === registrationKey(REG, 157) ? "1" : k === "agent-context" ? "# StayWise" : null;
    },
    async addr(name) {
      if (o.down) throw new Error("rpc down");
      if (name !== NAME) return null;
      return (o.addr === undefined ? key : o.addr) as `0x${string}` | null;
    },
    async data() {
      return null;
    },
  };
  const registry: RegistryReads = { ownerOf: async () => (o.owner ?? key) as `0x${string}` };
  const fetchImpl = vi.fn(
    async () =>
      new Response(JSON.stringify({ registrations: [{ agentId: 157, agentRegistry }] }), {
        status: 200,
      }),
  ) as unknown as typeof fetch;
  const a = agent(o.claim ? { ens: o.claim } : {});
  const market = { all: async () => [a] } as unknown as Pick<Market, "all">;
  return {
    a,
    ens,
    svc: (extra: { strict?: boolean; enforce?: boolean } = {}) =>
      ensService({
        verifier: ensVerifier({ ens, registry, fetchImpl }),
        reads: ens,
        market,
        ...extra,
      }),
  };
}

describe("ENS in the market", () => {
  it("badges an agent whose name resolves to its key and registry entry", async () => {
    const w = world();
    const badges = await w.svc().badges([w.a]);
    expect(badges.get(key.toLowerCase())).toEqual({ name: NAME, status: "verified" });
    expect(await w.svc().refusal(key)).toBeNull();
  });

  it("flags, and refuses to pay, an agent whose claimed name is someone else's", async () => {
    const w = world({ addr: privateKeyToAccount(generatePrivateKey()).address });
    const svc = w.svc();
    expect((await svc.badges([w.a])).get(key.toLowerCase())?.status).toBe("mismatch");
    expect(await svc.refusal(key)).toContain("isn't proven to be this agent");
    expect(await w.svc({ enforce: false }).refusal(key)).toBeNull();
  });

  it("works without ENS: no badge, no refusal; strict mode refuses what it can't check", async () => {
    const w = world({ down: true });
    expect((await w.svc().badges([w.a])).size).toBe(0);
    expect(await w.svc().refusal(key)).toBeNull();
    expect(await w.svc({ strict: true }).refusal(key)).not.toBeNull();
  });

  it("an agent with no claimed name has no badge and is never refused", async () => {
    const w = world();
    const plain = agent({ ens: undefined });
    expect((await w.svc().badges([plain])).size).toBe(0);
  });

  it("finds an agent by its name, by its address, or by what the name resolves to", async () => {
    const w = world();
    const svc = w.svc();
    expect((await svc.find("StayWise.Shikigami.eth"))?.agent).toBe(key);
    expect((await svc.find(key))?.name).toBe("StayWise");
    expect(await svc.find("nobody.shikigami.eth")).toBeNull();
    const unclaimed = world({ claim: "other.shikigami.eth" });
    // The listing claims another name, but this one resolves to its key: still found.
    expect((await unclaimed.svc().find(NAME))?.agent).toBe(key);
  });
});

describe("the tools", () => {
  const w = world();
  const svc = w.svc();
  const deps = {
    market: {
      agents: async () => [w.a],
      search: async () => ({ agents: [w.a], matched: true, total: 1 }),
    },
    ens: svc,
    saveQuotes: async () => {},
    hire: async () => {
      throw new Error("no");
    },
  } as unknown as ToolDeps;
  const ctx = { user: {} as never, chatId: "c" };

  it("find_agents takes a name and shows the name with its verified status", async () => {
    const out = await runTool(deps, ctx, "find_agents", { name: NAME });
    expect(JSON.parse(out.result.replace(/^[^[]*/, ""))[0]).toMatchObject({
      name: "StayWise",
      ens: NAME,
      ensStatus: "verified",
    });
    expect(out.card).toMatchObject({
      type: "agents",
      agents: [{ ens: NAME, ensStatus: "verified" }],
    });
    const none = await runTool(deps, ctx, "find_agents", { need: "nobody.shikigami.eth" });
    expect(none.result).toContain("No agent on the market has the ENS name");
  });

  it("agent_profile shows an agent's ENS checks and records", async () => {
    const out = await runTool(deps, ctx, "agent_profile", { agent: NAME });
    const p = JSON.parse(out.result);
    expect(p).toMatchObject({ name: "StayWise", ensStatus: "verified", ens: NAME });
    expect(p.ensRecords["agent-context"]).toBe("# StayWise");
    expect(p.ensChecks.some((c: string) => c.startsWith("ok:"))).toBe(true);
    expect((await runTool(deps, ctx, "agent_profile", { agent: "nope.eth" })).result).toContain(
      "No agent",
    );
  });
});
