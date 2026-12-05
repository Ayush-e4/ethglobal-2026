import { encodePaymentRequiredHeader } from "@x402/core/http";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { JsonStore } from "../store";
import { Buyer } from "./buyer";
import type { Hire } from "./config";
import { Ledger, type StoredLine } from "./ledger";
import { rfqTerms } from "./rfq";
import { Suppliers } from "./suppliers";

const agent = privateKeyToAccount(generatePrivateKey());
const JOB = `0x${"ab".repeat(32)}` as const;
const mem = <T>() => {
  const m = new Map<string, T>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: T) => void m.set(k, v),
    all: () => [...m],
  } as unknown as JsonStore<T>;
};
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const FIXED: Hire = {
  skill: "uniswap-price",
  name: "Uniswap Price",
  endpoint: "http://price",
  accountId: "0.0.11",
  feeUnits: BigInt(2000),
};
// two agents sell uniswap-price: Price (listed 0.002) and TWAP (listed 0.0016)
const AGENTS = {
  [addr(1)]: { name: "Uniswap Price", account: "0.0.11", endpoint: "http://price", fee: "2000" },
  [addr(2)]: { name: "Uniswap TWAP", account: "0.0.22", endpoint: "http://twap", fee: "1600" },
  [addr(3)]: { name: "Bank Check", account: "0.0.33", endpoint: "http://bank", fee: "1000" },
};
const record = (a: string, over: object = {}) => {
  const x = AGENTS[a as keyof typeof AGENTS] as (typeof AGENTS)[keyof typeof AGENTS];
  return {
    review: { status: "approved" },
    delivered: 8,
    disputes: 0,
    rating: null,
    signedListing: {
      record: {
        name: x.name,
        skill: a === addr(3) ? "bank-check" : "uniswap-price",
        kind: "lookup",
        endpoint: x.endpoint,
        hederaAccount: x.account,
        feeUnits: x.fee,
      },
    },
    ...over,
  };
};
function market(over: Record<string, object> = {}) {
  return vi.fn(async (url: URL | string) => {
    const path = new URL(String(url)).pathname;
    if (path === "/market/agents")
      return Response.json(
        Object.keys(AGENTS).map((a) => ({
          address: a,
          skill: a === addr(3) ? "bank-check" : "uniswap-price",
          kind: "lookup",
          review: { status: "approved" },
        })),
      );
    const a = path.split("/").pop() ?? "";
    return a in AGENTS ? Response.json(record(a, over[a])) : new Response("", { status: 404 });
  }) as unknown as typeof fetch;
}
const evm: Record<string, string> = { "0.0.11": addr(1), "0.0.22": addr(2), "0.0.33": addr(3) };
function setup(fetchImpl: typeof fetch, extra: object = {}) {
  const ledger = new Ledger({ store: mem<StoredLine>(), account: agent, topic: null });
  const suppliers = new Suppliers({
    marketUrl: "http://market",
    fixed: [FIXED],
    verify: async (r) => ({ ok: r.review?.status === "approved", reason: `${r.review?.status}` }),
    address: async (a) => evm[a] ?? "0x0",
    fetchImpl,
    ...extra,
  });
  return { ledger, suppliers, buyer: new Buyer({ suppliers, ledger, escrow: true, live: false }) };
}

describe("supplier discovery", () => {
  it("finds every approved agent that sells the skill, at its signed price", async () => {
    const { suppliers } = setup(market());
    const found = await suppliers.candidates("uniswap-price");
    expect(found.map((c) => [c.hire.name, c.hire.feeUnits])).toEqual([
      ["Uniswap Price", BigInt(2000)],
      ["Uniswap TWAP", BigInt(1600)],
    ]);
    expect(await suppliers.cheapest("uniswap-price")).toBe(BigInt(1600));
    expect(await suppliers.cheapest("bank-check")).toBe(BigInt(1000)); // found on the market, not in its settings
  });
  it("keeps only listed agents whose account is their own key, and the review-approved", async () => {
    const f = market({ [addr(2)]: { review: { status: "failed" } } });
    const { suppliers } = setup(f, {
      address: async (a: string) => (a === "0.0.22" ? addr(9) : evm[a]),
    });
    const found = await suppliers.candidates("uniswap-price");
    expect(found.map((c) => c.hire.name)).toEqual(["Uniswap Price"]);
  });
  it("can be pinned to its settings, and can exclude an agent by name", async () => {
    expect(
      (await setup(market(), { pinnedOnly: true }).suppliers.candidates("uniswap-price")).length,
    ).toBe(1);
    const ex = await setup(market(), { exclude: ["uniswap twap"] }).suppliers.candidates(
      "uniswap-price",
    );
    expect(ex.map((c) => c.hire.name)).toEqual(["Uniswap Price"]);
  });
  it("caches for a while, and falls back to its settings if the market is down", async () => {
    const f = market();
    let t = 0;
    const { suppliers } = setup(f, { now: () => t });
    await suppliers.candidates("uniswap-price");
    const calls = vi.mocked(f).mock.calls.length;
    await suppliers.candidates("uniswap-price");
    expect(vi.mocked(f).mock.calls.length).toBe(calls);
    t = 61_000;
    await suppliers.candidates("uniswap-price");
    expect(vi.mocked(f).mock.calls.length).toBeGreaterThan(calls);
    const down = setup((async () => new Response("", { status: 503 })) as unknown as typeof fetch);
    expect(await down.suppliers.candidates("uniswap-price")).toEqual([]);
  });
});

describe("buying: request for quotes", () => {
  it("chooses the cheaper agent and books one signed decision line", async () => {
    const { buyer, ledger } = setup(market());
    const pick = await buyer.pick("uniswap-price", { base: "ETH" }, JOB);
    expect(pick?.hire.name).toBe("Uniswap TWAP");
    const lines = ledger.all().map((l) => l.record);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      kind: "decision",
      amountUnits: "0",
      description:
        "Asked 2 agents for uniswap-price: Uniswap Price 0.002, Uniswap TWAP 0.0016. Chose Uniswap TWAP: cheapest with a clean record. Saved 0.0004.",
      procurement: {
        skill: "uniswap-price",
        savedUnits: "400",
        chosen: { name: "Uniswap TWAP", priceUnits: "1600" },
      },
    });
    expect(ledger.totals().costUnits).toBe("0"); // a decision moves no money
  });

  it("asks each agent for its live price: a dynamic price beats its listing", async () => {
    const f = market();
    // TWAP's listing says 0.0016 but it now asks 0.0025; Price answers at its listed 0.002
    const live = vi.fn(async (url: URL | string) => {
      const u = new URL(String(url));
      if (u.pathname !== "/answer") return f(url);
      const twap = u.host === "twap";
      const amount = twap ? "2500" : "2000";
      return new Response("{}", {
        status: 402,
        headers: {
          "PAYMENT-REQUIRED": encodePaymentRequiredHeader({
            x402Version: 2,
            resource: { url: u.href },
            accepts: [
              {
                scheme: "exact",
                network: "hedera:testnet",
                amount: "2000",
                asset: "0.0.1",
                payTo: "0.0.5",
                maxTimeoutSeconds: 60,
                extra: {},
              },
              {
                scheme: "exact",
                network: "hedera:testnet",
                amount,
                asset: "0.0.1",
                payTo: "0.0.9",
                maxTimeoutSeconds: 60,
                extra: { escrow: {} },
              },
            ],
          } as never),
        },
      });
    }) as unknown as typeof fetch;
    const { suppliers, ledger } = setup(live);
    const buyer = new Buyer({ suppliers, ledger, escrow: true, fetchImpl: live });
    const pick = await buyer.pick("uniswap-price", { base: "ETH" }, JOB);
    expect(pick?.hire.name).toBe("Uniswap Price");
    expect(pick?.hire.feeUnits).toBe(BigInt(2000));
    expect(ledger.all()[0]?.record.procurement?.asked.map((a) => a.priceUnits)).toEqual([
      "2000",
      "2500",
    ]);
  });

  it("skips an agent that fails its checks and says so", async () => {
    const { buyer, ledger } = setup(market({ [addr(2)]: { review: { status: "suspended" } } }));
    const pick = await buyer.pick("uniswap-price", { base: "ETH" }, JOB);
    expect(pick?.hire.name).toBe("Uniswap Price");
    expect(ledger.all()[0]?.record.procurement?.asked[1]).toMatchObject({
      eligible: false,
      note: "suspended",
    });
  });

  it("with one candidate, hires it as before (a plain decision line)", async () => {
    const { buyer, ledger } = setup(market(), { pinnedOnly: true });
    const pick = await buyer.pick("uniswap-price", { base: "ETH" }, JOB);
    expect(pick?.hire.name).toBe("Uniswap Price");
    const line = ledger.all()[0]?.record;
    expect(line?.description).toBe("Hired Uniswap Price: approved");
    expect(line?.procurement).toBeUndefined();
  });

  it("returns nothing when no agent sells the skill", async () => {
    const { buyer, ledger } = setup(market());
    expect(await buyer.pick("flights", {}, JOB)).toBeNull();
    expect(ledger.all()).toHaveLength(0);
  });
});

describe("request for quotes on the wire", () => {
  it("reads the escrow option's amount from a 402, and nothing from anything else", async () => {
    const d = { endpoint: "http://a", input: { base: "ETH" }, escrow: true };
    expect(
      await rfqTerms(d, (async () => new Response("{}", { status: 200 })) as never),
    ).toBeNull();
    expect(await rfqTerms(d, (async () => new Response("", { status: 402 })) as never)).toBeNull();
    expect(
      await rfqTerms(d, (async () => {
        throw new Error("down");
      }) as never),
    ).toBeNull();
  });
});
