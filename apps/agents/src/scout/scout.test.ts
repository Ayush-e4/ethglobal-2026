import { offerSigned } from "@app/records";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { JsonStore } from "../store";
import { openAiLuna } from "./inference";
import { Ledger, type StoredLine } from "./ledger";
import { ScoutPayer } from "./payer";
import { canBrief, parsePlan, Researcher } from "./research";
import { scoutQuote, scoutSupplier, toScoutOffer } from "./supplier";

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
const hires = [
  {
    skill: "uniswap-price",
    name: "Uniswap Price",
    endpoint: "http://u",
    accountId: "0.0.11",
    feeUnits: BigInt(2000),
  },
  {
    skill: "bank-check",
    name: "Bank Check",
    endpoint: "http://b",
    accountId: "0.0.12",
    feeUnits: BigInt(1000),
  },
];

describe("researcher", () => {
  const usage = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 200 };
  function setup(plan: string, verdict = { ok: true, reason: "approved" }) {
    const ledger = new Ledger({ store: mem<StoredLine>(), account: agent, topic: null });
    const pay = vi.fn(async () => ({
      answer: {
        title: "1 WETH = 3,000 USDC",
        lines: [{ label: "Route", value: "WETH → USDC" }],
        source: "Uniswap v3",
      },
      payTx: "0.0.5@9.9",
      payee: `0x${"cd".repeat(20)}` as const,
    }));
    const calls: string[] = [];
    const luna = {
      respond: vi.fn(async (r: { input: string }) => {
        calls.push(r.input);
        return { text: calls.length === 1 ? plan : "The brief.", usage };
      }),
    };
    const r = new Researcher({ luna, ledger, hires, pay, verify: async () => verdict });
    return { r, ledger, pay, luna, calls };
  }

  it("plans, verifies, pays an agent from its own mandate, writes, and books every line", async () => {
    const { r, ledger, pay, calls } = setup('{"lookups":[{"skill":"uniswap-price","base":"ETH"}]}');
    expect(await r.brief("ETH today", JOB)).toBe("The brief.");
    expect(pay).toHaveBeenCalledWith(hires[0], { base: "ETH" }, JOB);
    expect(calls[1]).toMatch(/1 WETH = 3,000 USDC/);
    const lines = ledger.all().map((l) => l.record);
    expect(lines.filter((l) => l.category === "inference")).toHaveLength(2);
    // 1000 in + 200 out = 100 + 100 units each call
    expect(lines.find((l) => l.category === "inference")?.amountUnits).toBe("200");
    const paid = lines.find((l) => l.category === "agent" && l.kind === "cost");
    expect(paid).toMatchObject({
      amountUnits: "2000",
      tx: "0.0.5@9.9",
      counterparty: { account: "0.0.11" },
    });
    expect(lines.find((l) => l.kind === "decision")?.description).toMatch(
      /^Hired Uniswap Price: approved/,
    );
    expect(ledger.totals().costUnits).toBe("2400");
  });

  it("skips an agent that fails verification, pays nothing, and says so on the books", async () => {
    const { r, ledger, pay } = setup('{"lookups":[{"skill":"uniswap-price","base":"ETH"}]}', {
      ok: false,
      reason: "the market's review says suspended",
    });
    await expect(r.brief("ETH today", JOB)).rejects.toThrow(/no agent on the market/);
    expect(pay).not.toHaveBeenCalled();
    expect(ledger.all().find((l) => l.record.kind === "decision")?.record.description).toMatch(
      /^Skipped Uniswap Price: .*suspended/,
    );
  });

  it("never pays for a lookup its form refuses, or an unknown agent", async () => {
    const { r, pay } = setup(
      '{"lookups":[{"skill":"bank-check","ifsc":"nope"},{"skill":"uniswap-price"}]}',
    );
    await expect(r.brief("x", JOB)).rejects.toThrow(/no brief/);
    expect(pay).not.toHaveBeenCalled();
  });

  it("reads a plan from messy text, and falls back to what the topic names", () => {
    expect(parsePlan('Sure: {"lookups":[]} done', "x")).toEqual([]);
    // a cut-off reply (the model ran out of output): the tokens the topic names, not stablecoins
    expect(parsePlan('{"lookups":[{"skill":"unis', "1 WBTC in USDC, vs ETH")).toEqual([
      { skill: "uniswap-price", base: "WBTC", quote: "USDC" },
      { skill: "uniswap-price", base: "WETH", quote: "USDC" },
    ]);
    expect(parsePlan("nonsense", "branch HDFC0000240 please")).toEqual([
      { skill: "bank-check", ifsc: "HDFC0000240" },
    ]);
  });
});

describe("inference", () => {
  it("calls only gpt-6-luna and reads usage, with cached tokens counted apart", async () => {
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body)).model).toBe("gpt-6-luna");
      return Response.json({
        output: [{ type: "message", content: [{ type: "output_text", text: " hi " }] }],
        usage: {
          input_tokens: 1000,
          output_tokens: 50,
          input_tokens_details: { cached_tokens: 400 },
        },
      });
    });
    const r = await openAiLuna("sk-test", f as never).respond({
      instructions: "i",
      input: "x",
      maxOutputTokens: 10,
    });
    expect(r).toEqual({
      text: "hi",
      usage: { inputTokens: 600, cachedInputTokens: 400, outputTokens: 50 },
    });
    await expect(
      openAiLuna(undefined).respond({ instructions: "", input: "", maxOutputTokens: 1 }),
    ).rejects.toThrow(/OPENAI_API_KEY/);
  });
});

describe("quotes and delivery", () => {
  it("offers a brief with terms its own key signed", async () => {
    const q = await scoutQuote(
      { agent, quotes: mem(), feeUsd: "$0.02" },
      { task: "t1", topic: "Uniswap" },
    );
    expect(q.feeUnits).toBe("20000");
    const o = toScoutOffer(q);
    expect(await offerSigned(o, agent.address, "t1")).toBe(true);
    expect(await offerSigned({ ...o, feeUnits: "1" }, agent.address, "t1")).toBe(false);
  });

  it("delivers the brief's hash and text under the job's escrow", async () => {
    const researcher = { brief: vi.fn(async () => "A brief.") };
    const out = await scoutSupplier(researcher as never).book(
      { topic: "x" } as never,
      {} as never,
      "ref",
      { escrowId: JOB },
    );
    expect(researcher.brief).toHaveBeenCalledWith("x", JOB);
    expect(out.result).toBe("A brief.");
    expect(out.bookingId).toMatch(/^brief:0x[0-9a-f]{64}$/);
  });
});

describe("its own mandate", () => {
  const registry = () => {
    const r = {
      isActive: vi.fn(async () => true),
      remaining: vi.fn(async () => BigInt(100_000)),
      allowance: vi.fn(async () => BigInt(0)),
      approve: vi.fn(async () => ({})),
      createMandate: vi.fn(async () => ({ id: BigInt(42) })),
    };
    return r;
  };
  const ids = { evmAddress: async (id: string) => `0x${id.slice(-2).padStart(40, "0")}` };

  it("makes a mandate owned and signed by Scout for only the agents it may hire, then reuses it", async () => {
    const reg = registry();
    const saved = mem<never>();
    const p = new ScoutPayer({
      registry: reg as never,
      ids: ids as never,
      agent,
      ownerAccount: "0.0.7",
      token: "0x0000000000000000000000000000000000068cda",
      hires,
      saved,
    });
    expect(await p.mandate(BigInt(2000))).toBe(BigInt(42));
    const [owner, params] = reg.createMandate.mock.calls[0] as unknown as [
      unknown,
      { agent: string; payees: string[]; budget: bigint },
    ];
    expect(owner).toBe(agent);
    expect(params.agent).toBe(agent.address);
    expect(params.payees).toHaveLength(2);
    expect(reg.approve).toHaveBeenCalledOnce();
    expect(await p.mandate(BigInt(2000))).toBe(BigInt(42));
    expect(reg.createMandate).toHaveBeenCalledOnce();
    // spent: a new one
    reg.remaining.mockResolvedValueOnce(BigInt(5));
    await p.mandate(BigInt(2000));
    expect(reg.createMandate).toHaveBeenCalledTimes(2);
  });
});

describe("settings", () => {
  it("treats the empty strings Compose passes as unset", async () => {
    const { loadScoutConfig } = await import("./config");
    const c = loadScoutConfig({
      SCOUT_PRIVATE_KEY: `0x${"11".repeat(32)}`,
      SCOUT_ACCOUNT_ID: "0.0.1",
      SCOUT_BOOKS_TOPIC_ID: "",
      HEDERA_NETWORK: "",
      MANDATE_REGISTRY_ID: "0.0.2",
      UNISWAP_PRICE_ACCOUNT_ID: "0.0.3",
      BANKCHECK_ACCOUNT_ID: "0.0.4",
      OPENAI_API_KEY: "",
    });
    expect(c.booksTopicId).toBeUndefined();
    expect(c.network).toBe("testnet");
    expect(c.hires.map((h) => h.skill)).toEqual(["uniswap-price", "bank-check"]);
  });

  it("only offers a brief it has data for: tokens it can price, or an IFSC code", () => {
    expect(canBrief("Uniswap Labs and the UNI token")).toBe(true);
    expect(canBrief("branch HDFC0000240")).toBe(true);
    expect(canBrief("open https://www.iana.org/help/example-domains")).toBe(false);
    expect(canBrief("USDC and DAI")).toBe(false); // stablecoins against USDC: nothing to price
  });
});
