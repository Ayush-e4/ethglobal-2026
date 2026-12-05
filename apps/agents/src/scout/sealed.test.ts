import type { EnsReads } from "@app/ens";
import { aadFor, decodeEnvelope, fingerprint, generateKeypair, openJson } from "@app/seal";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { agentSealing } from "../sealing";
import type { JsonStore } from "../store";
import { Ledger, type StoredLine } from "./ledger";
import { Researcher } from "./research";
import { sealedHire } from "./sealed-hire";
import type { AgentRecord } from "./trust";

const scout = privateKeyToAccount(generatePrivateKey());
const sealing = agentSealing(generatePrivateKey(), scout.address);
const LOOKUP = agentSealing(generatePrivateKey(), "0x00000000000000000000000000000000000000aa");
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
    feeUnits: 2000n,
  },
];
const record: AgentRecord = {
  address: LOOKUP.address,
  review: { status: "approved" },
  delivered: 5,
  disputes: 0,
  rating: null,
  erc8004: { agentId: "7" },
  sealKey: LOOKUP.publicKey,
  ens: "uniswap-price.shikigami.eth",
};
const ens = (v: string | null | Error): EnsReads => ({
  text: async () => {
    if (v instanceof Error) throw v;
    return v;
  },
  addr: async () => null,
  data: async () => null,
});
const ok = { ok: true, reason: "approved" };

describe("which key Scout seals to", () => {
  it("seals to a key its ENS name commits to, says so, and flags one ENS can't confirm", async () => {
    const v = await sealedHire(ens(LOOKUP.fingerprint), record, ok);
    expect(v).toMatchObject({ ok: true, seal: { status: "verified", key: LOOKUP.publicKey } });
    expect(v.reason).toMatch(/matches its ENS name/);
    for (const unconfirmed of [null, new Error("rpc down")]) {
      const u = await sealedHire(ens(unconfirmed), record, ok);
      expect(u).toMatchObject({ ok: true, seal: { status: "unverified" } });
      expect(u.reason).toMatch(/not confirmed by ENS/);
    }
    expect(await sealedHire(undefined, { ...record, ens: undefined }, ok)).toMatchObject({
      seal: { status: "unverified" },
    });
  });

  it("refuses an agent whose ENS record names another key: nothing is sent", async () => {
    const v = await sealedHire(ens(fingerprint(generateKeypair().publicKey)), record, ok);
    expect(v).toMatchObject({ ok: false });
    expect(v.seal).toBeUndefined();
  });

  it("asks in the clear, and says so, only when the agent publishes no key", async () => {
    const v = await sealedHire(ens(null), { ...record, sealKey: undefined }, ok);
    expect(v.ok).toBe(true);
    expect(v.seal).toBeUndefined();
    expect(v.reason).toMatch(/asked in the clear/);
    expect(await sealedHire(ens(null), record, { ok: false, reason: "no" })).toEqual({
      ok: false,
      reason: "no",
    });
  });
});

describe("a brief's sub-hires: sealed to the lookup agent, nothing on the public books", () => {
  const usage = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 200 };
  const answer = {
    title: "1 LINK = 14 USDC",
    lines: [{ label: "Route", value: "LINK → USDC" }],
    source: "Uniswap v3",
  };

  async function run(sealedVerdict: boolean) {
    const ledger = new Ledger({ store: mem<StoredLine>(), account: scout, topic: null });
    const pay = vi.fn(async (_h: unknown, _i: unknown, _j: unknown, _s?: unknown) => ({
      answer,
      payTx: "0.0.5@9.9",
      payee: `0x${"cd".repeat(20)}` as const,
    }));
    let n = 0;
    const luna = {
      respond: vi.fn(async () => ({
        text:
          n++ === 0
            ? '{"lookups":[{"skill":"uniswap-price","base":"LINK","quote":"USDC"}]}'
            : "The brief.",
        usage,
      })),
    };
    const r = new Researcher({
      luna,
      ledger,
      hires,
      pay,
      commit: sealing.commit,
      verify: async () => ({
        ok: true,
        reason: "approved",
        ...(sealedVerdict
          ? {
              seal: { key: LOOKUP.publicKey, address: LOOKUP.address, status: "verified" as const },
            }
          : {}),
      }),
    });
    await r.brief("LINK against USDC, for the private deal", JOB);
    return { ledger, pay };
  }

  it("sends the question sealed to the lookup agent's key, bound to its address", async () => {
    const { pay } = await run(true);
    const sealed = pay.mock.calls[0]?.[3] as { param: string };
    expect(sealed.param).not.toContain("LINK");
    const asked = openJson<{ input: Record<string, string>; replyTo: string }>(
      LOOKUP.secretKey,
      decodeEnvelope(sealed.param),
      aadFor("answer", LOOKUP.address),
    );
    expect(asked.input).toEqual({ base: "LINK", quote: "USDC" });
    expect(asked.replyTo).toHaveLength(1622); // the key the reply is sealed to: Scout's, one per call
  });

  it("files no topic, token or code on Scout's books: a commitment instead, the same for the same question", async () => {
    const { ledger } = await run(true);
    const lines = ledger.all().map((l) => l.record);
    const text = JSON.stringify(lines);
    for (const leak of ["LINK", "USDC for", "private deal"]) expect(text, leak).not.toContain(leak);
    const paid = lines.find((l) => l.kind === "cost" && l.category === "agent");
    expect(paid?.description).toMatch(
      /^Paid Uniswap Price for a lookup \(request c:[0-9a-f]{32}\)$/,
    );
    expect(paid).toMatchObject({
      amountUnits: "2000",
      tx: "0.0.5@9.9",
      counterparty: { account: "0.0.11" },
    });
    const again = await run(true);
    const same = again.ledger
      .all()
      .find((l) => l.record.kind === "cost" && l.record.category === "agent");
    expect(same?.record.description).toBe(paid?.description);
  });

  it("without a key it asks in the clear, and the books are just as private", async () => {
    const { ledger, pay } = await run(false);
    expect(pay.mock.calls[0]).toHaveLength(3);
    expect(JSON.stringify(ledger.all())).not.toContain("LINK");
  });
});
