import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { offerSigned } from "@app/records";
import { type Hex, keccak256, parseEther, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { type PaidJob, StillPending } from "../jobs/types";
import { JobWorker } from "../jobs/worker";
import { JsonStore } from "../store";
import { swapApp } from "./app";
import type { SwapChain } from "./chain";
import { loadSwapConfig } from "./config";
import { swapSupplier } from "./supplier";
import type { SwapQuote, SwapResult } from "./types";
import { OUT_TOKENS, SEPOLIA } from "./uniswap";

const agent = privateKeyToAccount(generatePrivateKey());
const ESCROW = `0x${"ab".repeat(32)}` as Hex;
const HASH = `0x${"cd".repeat(32)}` as Hex;
const BUYER = "0x1111111111111111111111111111111111111111";
const config = loadSwapConfig({
  SWAP_PRIVATE_KEY: generatePrivateKey(),
  SWAP_ACCOUNT_ID: "0.0.1234",
  MANDATE_REGISTRY_ID: "0.0.5678",
});

/** Sepolia, pretended: 0.0005 ETH quotes 23.38 USDC; every call is recorded. */
function fakeChain(o: Partial<SwapChain> = {}) {
  const chain = {
    address: agent.address,
    quote: vi.fn(async (_t, amountIn: bigint) => ({
      amountOut: (amountIn * BigInt(46_760_000_000)) / parseEther("1"), // 46,760 USDC per ETH, as the Sepolia pool has it
      fee: 3000,
      gas: BigInt(98_000),
    })),
    balance: vi.fn(async () => parseEther("0.05")),
    gasPrice: vi.fn(async () => BigInt(2_000_000_000)),
    swap: vi.fn(async () => HASH),
    receipt: vi.fn(async () => ({
      status: "success" as const,
      amountOut: BigInt(23_380_000),
      block: BigInt(1234),
    })),
    ...o,
  };
  return chain satisfies SwapChain;
}

function setup(chainOver: Partial<SwapChain> = {}) {
  const dir = mkdtempSync(`${tmpdir()}/swap-`);
  const quotes = new JsonStore<SwapQuote>(`${dir}/q.json`);
  const jobs = new JsonStore<PaidJob>(`${dir}/j.json`);
  const results = new JsonStore<SwapResult>(`${dir}/r.json`);
  const chain = fakeChain(chainOver);
  let nowS = 1_000_000;
  const setNow = (n: number) => {
    nowS = n;
  };
  const registry = {
    getEscrow: vi.fn(async () => ({ state: "held", mandateId: BigInt(1) })),
    markDelivered: vi.fn(async () => ({ transactionHash: "0xdelivered" })),
    refund: vi.fn(async () => ({ transactionHash: "0xrefund" })),
  };
  const market = { delivery: vi.fn(async () => ({})) };
  const worker = new JobWorker<SwapQuote>({
    registry: registry as never,
    agent,
    market,
    jobs,
    quotes,
    supplier: swapSupplier({ chain, results, deadlineSeconds: 300, now: () => nowS }),
  });
  const app = swapApp({
    config,
    registry: registry as never,
    agent,
    chain,
    quotes,
    jobs,
    results,
    worker,
  });
  const quote = async (q: Record<string, string> = {}) => {
    const res = await app.request(
      `/quote?${new URLSearchParams({ task: "t1", tokenOut: "USDC", amountIn: "0.0005", recipient: BUYER, ...q })}`,
    );
    return { res, body: (await res.json()) as Record<string, unknown> };
  };
  /** A paid job for the first quote made: held in escrow, ready for the worker. */
  const hold = async () => {
    const { body } = await quote();
    const key = (body.offers as { key: Hex }[])[0]?.key as Hex;
    jobs.set(ESCROW, {
      escrowId: ESCROW,
      quoteKey: key,
      task: "t1",
      guest: { firstName: "A", lastName: "B", email: "a@b.co", phone: "12345" },
      status: "held",
      startsAt: 0,
    });
  };
  return { app, quote, hold, quotes, jobs, results, chain, registry, market, worker, setNow };
}

describe("Swap: the quote", () => {
  it("offers the swap, signed with its key, with a floor under the Uniswap price", async () => {
    const t = setup();
    const { res, body } = await t.quote();
    expect(res.status).toBe(200);
    const o = (body.offers as (Parameters<typeof offerSigned>[0] & { feeUnits: string })[])[0];
    if (!o) throw new Error("no offer");
    expect(await offerSigned(o, agent.address, "t1")).toBe(true);
    expect(o.feeUnits).toBe("50000"); // $0.05 in USDC units
    const q = t.quotes.get(o.key as string) as SwapQuote;
    expect(q.expectedOut).toBe("23380000"); // 23.38 USDC for 0.0005 ETH
    expect(q.minOut).toBe("22678600"); // 3% under
    expect(q.recipient).toBe(BUYER);
    expect(q.poolFee).toBe(3000);
  });

  it("refuses, before anything is paid, a swap it could never do", async () => {
    const t = setup();
    const bad: Record<string, string>[] = [
      { amountIn: "0.01" }, // over the cap
      { amountIn: "0" },
      { tokenIn: "DAI" },
      { tokenOut: "DOGE" },
      { recipient: "0x123" },
      { recipient: "0x0000000000000000000000000000000000000000" },
      { recipient: SEPOLIA.swapRouter02 },
      { recipient: OUT_TOKENS.USDC?.address as string },
      { recipient: agent.address },
      { recipient: "0x0000000000000000000000000000000000000001" }, // SwapRouter02: the sender (the agent)
      { recipient: "0x0000000000000000000000000000000000000002" }, // SwapRouter02: the router itself
      { recipient: "0x0000000000000000000000000000000000000009" }, // a precompile
    ];
    for (const b of bad) expect((await t.quote(b)).res.status, JSON.stringify(b)).toBe(400);
    expect(t.chain.swap).not.toHaveBeenCalled();
  });

  it("makes no offer when it can't price the swap or can't fund it", async () => {
    const noPool = setup({
      quote: vi.fn(async () => {
        throw new Error("no pool");
      }),
    });
    expect((await noPool.quote()).res.status).toBe(400);
    const poor = setup({ balance: vi.fn(async () => parseEther("0.0005")) }); // the swap, no gas
    const r = await poor.quote();
    expect(r.res.status).toBe(503);
    expect(r.body.error).toBe("unavailable");
    expect(poor.quotes.all()).toHaveLength(0);
  });
});

describe("Swap: the job", () => {
  it("swaps to the buyer, then delivers with a hash of the transaction", async () => {
    const t = setup();
    await t.hold();
    await t.worker.process(ESCROW);
    expect(t.chain.swap).toHaveBeenCalledOnce();
    expect(t.chain.swap).toHaveBeenCalledWith({
      tokenOut: OUT_TOKENS.USDC?.address,
      fee: 3000,
      amountIn: parseEther("0.0005"),
      minOut: BigInt(22_678_600),
      recipient: BUYER,
      deadline: BigInt(1_000_300),
    });
    expect(t.registry.markDelivered).toHaveBeenCalledWith(agent, ESCROW, keccak256(toHex(HASH)));
    expect(t.registry.refund).not.toHaveBeenCalled();
    const job = t.jobs.get(ESCROW);
    expect(job?.status).toBe("delivered");
    expect(job?.result).toContain(`https://sepolia.etherscan.io/tx/${HASH}`);
    expect(job?.result).toContain("23.38 USDC");
    const r = await t.app.request(`/jobs/${ESCROW}/result`);
    expect(await r.json()).toMatchObject({ hash: HASH, status: "success", amountOut: "23380000" });
  });

  it("refunds the fee when the swap reverts on chain", async () => {
    const t = setup({
      receipt: vi.fn(async () => ({
        status: "reverted" as const,
        amountOut: BigInt(0),
        block: BigInt(9),
      })),
    });
    await t.hold();
    await t.worker.process(ESCROW);
    expect(t.registry.markDelivered).not.toHaveBeenCalled();
    expect(t.registry.refund).toHaveBeenCalledOnce();
    expect(t.jobs.get(ESCROW)?.status).toBe("refunded");
    expect(t.jobs.get(ESCROW)?.note).toMatch(/reverted/);
  });

  it("refunds when the swap can't be sent (the price moved past the floor)", async () => {
    const t = setup({
      swap: vi.fn(async () => {
        throw new Error("Too little received");
      }),
    });
    await t.hold();
    await t.worker.process(ESCROW);
    expect(t.registry.refund).toHaveBeenCalledOnce();
    expect(t.jobs.get(ESCROW)?.note).toMatch(/not sent: Too little received/);
    expect(t.results.get(ESCROW)).toBeUndefined();
  });

  it("refunds, without swapping, when its wallet can't cover the swap and gas by then", async () => {
    let calls = 0;
    const t = setup({
      balance: vi.fn(async () => (calls++ === 0 ? parseEther("1") : parseEther("0.0005"))),
    });
    await t.hold(); // quoted while funded
    await t.worker.process(ESCROW);
    expect(t.chain.swap).not.toHaveBeenCalled();
    expect(t.registry.refund).toHaveBeenCalledOnce();
    expect(t.jobs.get(ESCROW)?.note).toMatch(/too little ETH/);
  });

  it("keeps the job pending, never refunding, while a sent swap is not mined", async () => {
    const t = setup({ receipt: vi.fn(async () => ({ status: "pending" as const })) });
    await t.hold();
    await expect(t.worker.process(ESCROW)).rejects.toBeInstanceOf(StillPending);
    t.setNow(1_000_000 + 300 + 100); // past the deadline, inside the margin
    await expect(t.worker.process(ESCROW)).rejects.toBeInstanceOf(StillPending);
    expect(t.registry.refund).not.toHaveBeenCalled();
    expect(t.chain.swap).toHaveBeenCalledOnce();
    expect(t.jobs.get(ESCROW)?.status).toBe("booking");
  });

  it("refunds a swap that never landed only after its deadline and margin", async () => {
    const t = setup({ receipt: vi.fn(async () => ({ status: "pending" as const })) });
    await t.hold();
    await expect(t.worker.process(ESCROW)).rejects.toBeInstanceOf(StillPending);
    t.setNow(1_000_000 + 300 + 121);
    await t.worker.process(ESCROW);
    expect(t.registry.refund).toHaveBeenCalledOnce();
    expect(t.jobs.get(ESCROW)?.note).toMatch(/never landed/);
  });

  it("does not refund a report on a swap that landed (tokens and refund), and says why", async () => {
    const t = setup();
    await t.hold();
    await t.worker.process(ESCROW);
    t.registry.getEscrow.mockResolvedValue({ state: "disputed", mandateId: BigInt(1) });
    const r = await t.worker.onDispute(ESCROW, "wrong details");
    expect(r.outcome).toBe("declined");
    expect(t.registry.refund).not.toHaveBeenCalled();
    expect(t.jobs.get(ESCROW)?.status).toBe("delivered");
    expect(t.jobs.get(ESCROW)?.note).toMatch(/Reported, not refunded: the swap landed/);
    const http = await t.app.request(`/jobs/${ESCROW}/dispute`, { method: "POST" });
    expect(http.status).toBe(200);
    expect(t.registry.refund).not.toHaveBeenCalled();
  });

  it("still refunds a report when the swap never happened", async () => {
    const t = setup();
    await t.hold();
    t.registry.getEscrow.mockResolvedValue({ state: "disputed", mandateId: BigInt(1) });
    const r = await t.worker.onDispute(ESCROW, "x");
    expect(r.outcome).toBe("refunded");
    expect(t.registry.refund).toHaveBeenCalledOnce();
  });

  it("never sends a second swap when a job is retried", async () => {
    const t = setup();
    await t.hold();
    const supplier = swapSupplier({
      chain: t.chain,
      results: t.results,
      deadlineSeconds: 300,
    });
    const quote = t.quotes.all()[0]?.[1] as SwapQuote;
    const guest = t.jobs.get(ESCROW)?.guest as never;
    await supplier.book(quote, guest, "r", { escrowId: ESCROW });
    await supplier.book(quote, guest, "r", { escrowId: ESCROW }); // e.g. the payout call timed out
    expect(t.chain.swap).toHaveBeenCalledOnce();
    // After a crash between sending and the receipt: it waits for the same transaction.
    t.results.set(ESCROW, { hash: HASH, status: "sent" });
    const again = await supplier.book(quote, guest, "r", { escrowId: ESCROW });
    expect(again.bookingId).toBe(HASH);
    expect(t.chain.swap).toHaveBeenCalledOnce();
  });
});
