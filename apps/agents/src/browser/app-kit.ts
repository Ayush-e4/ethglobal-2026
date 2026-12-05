import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { vi } from "vitest";
import { newReadToken } from "../jobs/read-token";
import type { PaidJob } from "../jobs/types";
import { JobWorker } from "../jobs/worker";
import { JsonStore } from "../store";
import { browseApp } from "./app";
import { Approvals } from "./approvals";
import { loadBrowseConfig } from "./config";
import { StepLogs } from "./steps";
import { browseSupplier } from "./supplier";
import type { BrowseQuote, BrowseResult } from "./types";

export const agent = privateKeyToAccount(generatePrivateKey());
export const buyer = privateKeyToAccount(generatePrivateKey());
export const stranger = privateKeyToAccount(generatePrivateKey());
export const ESCROW = `0x${"ab".repeat(32)}` as Hex;
export const config = loadBrowseConfig({
  BROWSE_PRIVATE_KEY: generatePrivateKey(),
  BROWSE_ACCOUNT_ID: "0.0.1234",
  MANDATE_REGISTRY_ID: "0.0.5678",
});
export const GOOD = {
  task: "t1",
  goal: "Find the cheapest book in Mystery and tell me its price",
  startUrl: "https://books.toscrape.com/",
};

export function setup(run?: () => Promise<BrowseResult>) {
  const dir = mkdtempSync(`${tmpdir()}/browse-app-`);
  const quotes = new JsonStore<BrowseQuote>(`${dir}/q.json`);
  const jobs = new JsonStore<PaidJob>(`${dir}/j.json`);
  const results = new JsonStore<BrowseResult>(`${dir}/r.json`);
  const logs = new StepLogs(`${dir}/steps`);
  const approvals = new Approvals();
  const registry = {
    getEscrow: vi.fn(async () => ({ state: "held", mandateId: 1n })),
    getMandate: vi.fn(async () => ({ owner: buyer.address, agent: buyer.address })),
    markDelivered: vi.fn(async () => ({ transactionHash: "0xdelivered" })),
    refund: vi.fn(async () => ({ transactionHash: "0xrefund" })),
  };
  const market = { delivery: vi.fn(async () => ({})) };
  const runFn = vi.fn(run ?? (async () => ok));
  const worker = new JobWorker<BrowseQuote>({
    registry: registry as never,
    agent,
    market,
    jobs,
    quotes,
    supplier: browseSupplier({ results, run: runFn }),
  });
  const app = browseApp({
    config,
    registry: registry as never,
    agent,
    quotes,
    jobs,
    results,
    worker,
    logs,
    approvals,
  });
  return { app, quotes, jobs, results, logs, approvals, registry, market, worker, runFn };
}
export const ok: BrowseResult = {
  success: true,
  answer: "Quiet Fog, £12.50",
  findings: [],
  steps: 3,
  tokens: 900,
  resultHash: "ab".repeat(32),
};
export const READ = newReadToken();
export const auth = { authorization: `Bearer ${READ.token}` };
/** A job whose buyer holds the read token (what /book hands back). */
export const privateJob = (t: { jobs: JsonStore<PaidJob> }, over: Partial<PaidJob> = {}) =>
  t.jobs.set(ESCROW, {
    escrowId: ESCROW,
    status: "held",
    readTokenHash: READ.hash,
    ...over,
  } as never);
