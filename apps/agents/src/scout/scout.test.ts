import { offerSigned } from "@app/records";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { JsonStore } from "../store";
import { openAiLuna } from "./inference";
import { Ledger, type StoredLine } from "./ledger";
import { ScoutPayer } from "./payer";
import { parsePlan, Researcher } from "./research";
import { scoutQuote, scoutSupplier, toScoutOffer } from "./supplier";
import { marketRecord, verifyAgent } from "./trust";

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
const good = {
  address: "0x1",
  review: { status: "approved" },
  delivered: 5,
  disputes: 0,
  rating: null,
  erc8004: { agentId: "7" },
};

describe("trust: verify before paying", () => {
  it("passes an approved agent with a clean record, and says why", async () => {
    const v = await verifyAgent(good);
    expect(v.ok).toBe(true);
    expect(v.reason).toMatch(/approved.*ERC-8004 agent #7/);
  });
  it("skips unreviewed, problem-ridden or badly rated agents", async () => {
    expect((await verifyAgent({ ...good, review: null })).reason).toMatch(/not reviewed/);
    expect((await verifyAgent({ ...good, review: { status: "suspended" } })).ok).toBe(false);
    expect((await verifyAgent({ ...good, delivered: 5, disputes: 3 })).reason).toMatch(
      /3 problems/,
    );
    expect((await verifyAgent({ ...good, rating: { average: 2, count: 5 } })).reason).toMatch(
      /rated only/,
    );
  });
  it("runs extra verifiers (an ENS check plugs in here)", async () => {
    const v = await verifyAgent(good, [() => ({ ok: false, reason: "no ENS name" })]);
    expect(v).toEqual({ ok: false, reason: "no ENS name" });
  });
  it("reads the record from the market, or null", async () => {
    const f = vi.fn(async () =>
      Response.json({
        review: { status: "approved" },
        delivered: 2,
        disputes: 0,
        rating: { average: 4.5, count: 2 },
        erc8004: { agentId: "3" },
      }),
    );
    expect(await marketRecord("http://api", "0xabc", f as never)).toMatchObject({
      delivered: 2,
      erc8004: { agentId: "3" },
    });
    expect(
      await marketRecord(
        "http://api",
        "0xabc",
        (async () => new Response("", { status: 404 })) as never,
      ),
    ).toBeNull();
  });
});

describe("ledger", () => {
  const make = (submit: (m: object) => Promise<{ seq: number; tx: string }>) =>
    new Ledger({
      store: mem<StoredLine>(),
      account: agent,
      topic: { topicId: "0.0.9", submit },
      log: () => {},
    });
  const line = (id: string) => ({
    id,
    kind: "cost" as const,
    category: "agent" as const,
    job: JOB,
    amountUnits: "1000",
    description: id,
    tx: "0.0.5@1.2",
  });

  it("signs, keeps once per id, and writes to the topic in order", async () => {
    const sent: string[] = [];
    const l = make(async (m) => {
      sent.push((m as { record: { id: string } }).record.id);
      return { seq: sent.length, tx: `0.0.9@${sent.length}.0` };
    });
    await l.add(line("line-1"));
    await l.add(line("line-2"));
    await l.add(line("line-1")); // same id: kept once
    await l.publishPending();
    expect(sent).toEqual(["line-1", "line-2"]);
    expect(l.all().map((x) => x.hcs?.seq)).toEqual([1, 2]);
    expect(l.totals().costUnits).toBe("2000");
  });

  it("a line that missed the topic is retried, before any later one", async () => {
    let fail = true;
    const sent: string[] = [];
    const l = make(async (m) => {
      if (fail) throw new Error("down");
      sent.push((m as { record: { id: string } }).record.id);
      return { seq: sent.length, tx: "t" };
    });
    await l.add(line("line-1"));
    await l.add(line("line-2"));
    await l.publishPending();
    expect(l.all().every((x) => !x.hcs)).toBe(true);
    fail = false;
    await l.publishPending();
    expect(sent).toEqual(["line-1", "line-2"]);
  });
});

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
    expect(pay).toHaveBeenCalledWith(hires[0], { base: "ETH" });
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
    await r.brief("ETH today", JOB);
    expect(pay).not.toHaveBeenCalled();
    expect(ledger.all().find((l) => l.record.kind === "decision")?.record.description).toMatch(
      /^Skipped Uniswap Price: .*suspended/,
    );
  });

  it("never pays for a lookup its form refuses, or an unknown agent", async () => {
    const { r, pay } = setup(
      '{"lookups":[{"skill":"bank-check","ifsc":"nope"},{"skill":"uniswap-price"}]}',
    );
    await r.brief("x", JOB);
    expect(pay).not.toHaveBeenCalled();
  });

  it("reads a plan from messy text, and falls back to an IFSC code in the topic", () => {
    expect(parsePlan('Sure: {"lookups":[]} done', "x")).toEqual([]);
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
