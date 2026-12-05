import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { JsonStore } from "../store";
import { answerProblem } from "./check";
import { Ledger, type StoredLine } from "./ledger";
import { type PendingSub, SubEscrows } from "./subescrow";

const agent = privateKeyToAccount(generatePrivateKey());
const JOB = `0x${"ab".repeat(32)}` as const;
const ESC = `0x${"cd".repeat(32)}` as const;
const HASH = `0x${"11".repeat(32)}` as const;
const PAYEE = `0x${"ee".repeat(20)}` as const;
const hire = { name: "Uniswap Price", accountId: "0.0.11", endpoint: "http://u" };
const answer = {
  title: "1 WETH = 3,000 USDC on Uniswap v3",
  lines: [{ label: "Price", value: "3,000" }],
  source: "Uniswap v3",
};
const mem = <T>() => {
  const m = new Map<string, T>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: T) => void m.set(k, v),
    delete: (k: string) => void m.delete(k),
    all: () => [...m],
  } as unknown as JsonStore<T>;
};

/** A registry that is whatever state the test says, and records what Scout does to it. */
function world(start = "held") {
  const e = { state: start, resultHash: HASH, deliverBy: 2_000n };
  const calls: string[] = [];
  const act = (name: string, state: string, transactionHash: string) => async () => {
    calls.push(name);
    e.state = state;
    return { transactionHash };
  };
  const registry = {
    getEscrow: vi.fn(async () => ({ ...e })),
    release: vi.fn(act("release", "released", "0xrel")),
    dispute: vi.fn(act("dispute", "disputed", "0xdis")),
    reclaim: vi.fn(act("reclaim", "refunded", "0xrec")),
  };
  return { e, calls, registry };
}
function setup(
  w: ReturnType<typeof world>,
  over: { now?: number; fetchImpl?: typeof fetch; waitMs?: number } = {},
) {
  const ledger = new Ledger({ store: mem<StoredLine>(), account: agent, topic: null });
  const pending = mem<PendingSub>();
  const subs = new SubEscrows({
    registry: w.registry as never,
    agent,
    ledger,
    pending,
    sleep: async () => {},
    pollMs: 1,
    waitMs: over.waitMs ?? 3,
    now: () => over.now ?? 1_000,
    fetchImpl: over.fetchImpl,
    log: () => {},
  });
  const ask = (
    answerHash = HASH,
    a = answer,
    asked: Record<string, unknown> = { base: "ETH" },
  ) => ({
    escrowId: ESC,
    job: JOB,
    hire,
    payee: PAYEE,
    amountUnits: 2000n,
    answer: a,
    answerHash,
    asked,
  });
  const lines = () => ledger.all().map((l) => l.record);
  return { subs, ledger, pending, ask, lines };
}

describe("is the answer worth paying for", () => {
  it("wants it non-empty and about what was asked", () => {
    expect(answerProblem({ base: "ETH", quote: "USDC" }, answer)).toBeNull();
    expect(answerProblem({ ifsc: "HDFC0000240" }, answer)).toMatch(/doesn't mention HDFC0000240/);
    expect(answerProblem({}, { ...answer, lines: [] })).toMatch(/empty/);
    expect(answerProblem({}, { ...answer, title: " " })).toMatch(/empty/);
    expect(answerProblem({}, { ...answer, lines: [{ label: "x", value: "" }] })).toMatch(/blank/);
    expect(answerProblem({ amount: 5, base: "weth" }, answer)).toBeNull();
  });
});

describe("Scout settles a lookup it paid into escrow", () => {
  it("releases at once when the agent delivered the answer Scout got, and says so on the books", async () => {
    const w = world("delivered");
    const { subs, ask, lines, pending } = setup(w);
    expect(await subs.settle(ask())).toBe("released");
    expect(w.calls).toEqual(["release"]);
    expect(lines().find((l) => l.id.endsWith("-released"))).toMatchObject({
      escrow: ESC,
      job: JOB,
      tx: "0xrel",
      description: expect.stringMatching(/^Released Uniswap Price's fee/),
    });
    expect(lines().map((l) => l.id.split("-").pop())).toEqual(["delivered", "released"]);
    expect(pending.all()).toHaveLength(0);
  });

  it("settle and sweep racing on one escrow release it once, and settle still sees 'released'", async () => {
    const w = world("delivered");
    const { subs, ask, pending } = setup(w);
    w.registry.release.mockImplementation(async () => {
      w.calls.push("release");
      await new Promise((r) => setTimeout(r, 20)); // the sweep arrives mid-release
      w.e.state = "released";
      return { transactionHash: "0xrel" };
    });
    const settling = subs.settle(ask());
    await new Promise((r) => setTimeout(r, 5));
    await subs.sweep();
    expect(await settling).toBe("released");
    expect(w.calls).toEqual(["release"]);
    expect(pending.all()).toHaveLength(0);
  });

  it("waits for the agent to mark it delivered, then releases", async () => {
    const w = world("held");
    const { subs, ask } = setup(w, { waitMs: 10 });
    let polls = 0;
    w.registry.getEscrow.mockImplementation(async () => {
      if (++polls === 4) w.e.state = "delivered";
      return { ...w.e };
    });
    expect(await subs.settle(ask())).toBe("released");
  });

  it("disputes an answer that doesn't match what was asked, and books the refund as a credit", async () => {
    const w = world("delivered");
    const refund = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ deliveredTx: "0xdel" });
      w.e.state = "refunded";
      return Response.json({ outcome: "refunded", refundTx: "0xref" });
    });
    const { subs, ask, lines, ledger } = setup(w, { fetchImpl: refund as never });
    await ledger.add({
      id: "cost-1",
      kind: "cost",
      category: "agent",
      job: JOB,
      amountUnits: "2000",
      description: "paid",
      escrow: ESC,
    });
    const out = await subs.settle(ask(HASH, answer, { base: "UNI" }));
    expect(out).toBe("refunded");
    expect(w.calls).toEqual(["dispute"]);
    expect(String(refund.mock.calls.find((c) => c[1]?.method === "POST")?.[0])).toBe(
      `http://u/escrows/${ESC}/dispute`,
    );
    const credit = lines().find((l) => l.kind === "credit");
    expect(credit).toMatchObject({
      amountUnits: "2000",
      escrow: ESC,
      tx: "0xref",
      category: "agent",
    });
    expect(lines().find((l) => l.description.startsWith("Disputed"))?.description).toMatch(
      /did not match the request/,
    );
    // the cost is reversed: the books net to nothing for this lookup
    expect(ledger.totals().costUnits).toBe("0");
  });

  it("disputes when the agent delivered a different answer than the one it sent", async () => {
    const w = world("delivered");
    const { subs, ask } = setup(w, {
      fetchImpl: (async () => new Response("{}", { status: 500 })) as never,
    });
    expect(await subs.settle(ask(`0x${"22".repeat(32)}`))).toBe("disputed");
    expect(w.calls).toEqual(["dispute"]);
  });

  it("a dispute the agent hasn't refunded yet stays pending, and sweep books the credit when it does", async () => {
    const w = world("delivered");
    const down = (async () => new Response("no", { status: 503 })) as never;
    const { subs, ask, pending, lines } = setup(w, { fetchImpl: down });
    expect(await subs.settle(ask(`0x${"22".repeat(32)}`))).toBe("disputed");
    expect(pending.get(ESC)?.step).toBe("refund");
    expect(lines().some((l) => l.kind === "credit")).toBe(false);
    w.e.state = "refunded";
    await subs.sweep();
    expect(lines().some((l) => l.kind === "credit")).toBe(true);
    expect(pending.all()).toHaveLength(0);
  });

  it("never releases what was not delivered: it stays pending, and is reclaimed after deliverBy", async () => {
    const w = world("held");
    const { subs, ask, pending, lines } = setup(w);
    expect(await subs.settle(ask())).toBe("pending");
    expect(w.calls).toEqual([]);
    expect(pending.get(ESC)).toBeDefined();
    // later, still before the deadline: nothing; after it: reclaimed, and the cost reversed
    await subs.sweep();
    expect(w.calls).toEqual([]);
    const late = setup(w, { now: 2_001 });
    late.pending.set(ESC, pending.get(ESC) as PendingSub);
    await late.subs.sweep();
    expect(w.calls).toEqual(["reclaim"]);
    expect(
      late
        .lines()
        .map((l) => l.kind)
        .sort(),
    ).toEqual(["credit", "decision"]);
    expect(late.lines().find((l) => l.kind === "credit")?.tx).toBe("0xrec");
    expect(lines()).toHaveLength(0);
  });

  it("a late delivery is released by sweep", async () => {
    const w = world("held");
    const { subs, ask } = setup(w);
    expect(await subs.settle(ask())).toBe("pending");
    w.e.state = "delivered";
    await subs.sweep();
    expect(w.calls).toEqual(["release"]);
  });

  it("an escrow Scout signed but got no answer for is kept, booked, and reclaimed", async () => {
    const w = world("held");
    const { subs, pending, lines } = setup(w);
    await subs.adopt(ESC, JOB, hire, PAYEE, 2000n);
    expect(lines()[0]).toMatchObject({ kind: "cost", escrow: ESC, amountUnits: "2000" });
    expect(pending.get(ESC)?.problem).toBe("no answer came back");
    // a payment that never settled has nothing to keep
    const none = world("none");
    const b = setup(none);
    await b.subs.adopt(ESC, JOB, hire, PAYEE, 2000n);
    expect(b.pending.all()).toHaveLength(0);
  });
});
