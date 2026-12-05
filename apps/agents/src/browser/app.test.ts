import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { offerSigned } from "@app/records";
import { approveStepMessage } from "@app/shared";
import { type Hex, keccak256, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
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

const agent = privateKeyToAccount(generatePrivateKey());
const buyer = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const ESCROW = `0x${"ab".repeat(32)}` as Hex;
const config = loadBrowseConfig({
  BROWSE_PRIVATE_KEY: generatePrivateKey(),
  BROWSE_ACCOUNT_ID: "0.0.1234",
  MANDATE_REGISTRY_ID: "0.0.5678",
});
const GOOD = {
  task: "t1",
  goal: "Find the cheapest book in Mystery and tell me its price",
  startUrl: "https://books.toscrape.com/",
};

function setup(run?: () => Promise<BrowseResult>) {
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
const ok: BrowseResult = {
  success: true,
  answer: "Quiet Fog, £12.50",
  findings: [],
  steps: 3,
  tokens: 900,
  resultHash: "ab".repeat(32),
};
const READ = newReadToken();
const auth = { authorization: `Bearer ${READ.token}` };
/** A job whose buyer holds the read token (what /book hands back). */
const privateJob = (t: { jobs: JsonStore<PaidJob> }, over: Partial<PaidJob> = {}) =>
  t.jobs.set(ESCROW, {
    escrowId: ESCROW,
    status: "held",
    readTokenHash: READ.hash,
    ...over,
  } as never);
const q = (o: Record<string, string>) => `/quote?${new URLSearchParams({ ...GOOD, ...o })}`;

describe("Browse: the quote", () => {
  it("offers the job, signed with its key, and says what it will never do", async () => {
    const t = setup();
    const res = await t.app.request(q({}));
    expect(res.status).toBe(200);
    const { offers } = (await res.json()) as {
      offers: Parameters<typeof offerSigned>[0] & { details: string[] }[];
    };
    const o = offers[0] as Parameters<typeof offerSigned>[0] & {
      details: string[];
      feeUnits: string;
    };
    expect(await offerSigned(o, agent.address, "t1")).toBe(true);
    expect(o.feeUnits).toBe("100000"); // $0.10 in USDC units
    expect(o.details.join(" ")).toMatch(/Never logs in, pays or solves CAPTCHAs/);
    expect(t.quotes.get(o.key)?.domains).toEqual(["books.toscrape.com"]);
  });

  it("refuses, before anything is paid, a job it could never do", async () => {
    const t = setup();
    const cases: Record<string, string>[] = [
      { startUrl: "http://books.toscrape.com/" },
      { startUrl: "https://169.254.169.254/latest" },
      { startUrl: "https://localhost/" },
      { allowedDomains: "other.org" },
      { goal: "" },
    ];
    for (const bad of cases)
      expect((await t.app.request(q(bad))).status, JSON.stringify(bad)).toBe(400);
  });

  it("keeps the buyer's allow-list and pre-approval in the quote", async () => {
    const t = setup();
    const res = await t.app.request(
      q({ allowedDomains: "books.toscrape.com, quotes.toscrape.com", allowSubmit: "true" }),
    );
    const key = ((await res.json()) as { offers: { key: string }[] }).offers[0]?.key as string;
    expect(t.quotes.get(key)).toMatchObject({
      domains: ["books.toscrape.com", "quotes.toscrape.com"],
      allowSubmit: true,
    });
  });
});

describe("Browse: watching a job and answering its question", () => {
  it("serves the steps (JSON, and a stream), and a step's screenshot", async () => {
    const t = setup();
    privateJob(t);
    const log = t.logs.create(ESCROW);
    log.add({ type: "status", text: "Opening" });
    log.add({ type: "step", label: 'Click "Mystery"' }, Buffer.from("jpeg"));
    log.add({ type: "result", success: true, text: "done" });
    const j = (await (
      await t.app.request(`/jobs/${ESCROW}/steps?after=1`, { headers: auth })
    ).json()) as {
      events: { seq: number; shot?: string }[];
      done: boolean;
    };
    expect(j.done).toBe(true);
    expect(j.events.map((e) => e.seq)).toEqual([2, 3]);
    expect(j.events[0]?.shot).toBe(`/jobs/${ESCROW}/steps/2/shot`);
    const shot = await t.app.request(`/jobs/${ESCROW}/steps/2/shot`, { headers: auth });
    expect(shot.headers.get("content-type")).toBe("image/jpeg");
    const sse = await t.app.request(`/jobs/${ESCROW}/steps`, {
      headers: { accept: "text/event-stream", ...auth },
    });
    const text = await sse.text();
    expect(text).toContain("id: 1");
    expect(text).toContain('"label":"Click \\"Mystery\\""');
    expect(
      (await t.app.request(`/jobs/0x${"cd".repeat(32)}/steps`, { headers: auth })).status,
    ).toBe(404);
  });

  it("takes an answer only from the buyer, signed for that very question", async () => {
    const t = setup();
    t.jobs.set(ESCROW, {} as never);
    const asked = t.approvals.ask(ESCROW, "Press Send", 30, t.logs.create(ESCROW));
    const w = t.approvals.firstWaiting();
    expect(w?.what).toBe("Press Send");
    const post = async (who: typeof buyer, approve: boolean, id = w?.id as string) =>
      t.app.request(`/jobs/${ESCROW}/approvals/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          approve,
          signature: await who.signMessage({ message: approveStepMessage(ESCROW, id, approve) }),
        }),
      });
    expect((await post(stranger, true)).status).toBe(403);
    // A "yes" signed can't be replayed as a "no": the signature covers the decision.
    const flipped = await t.app.request(`/jobs/${ESCROW}/approvals/${w?.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        approve: false,
        signature: await buyer.signMessage({
          message: approveStepMessage(ESCROW, w?.id as string, true),
        }),
      }),
    });
    expect(flipped.status).toBe(403);
    expect((await post(buyer, true)).status).toBe(200);
    expect(await asked).toBe("approved");
    expect((await post(buyer, true)).status).toBe(409); // already answered
  });

  it("shows what is waiting: the question, the page, when it lapses, and its screenshot", async () => {
    const t = setup();
    privateJob(t);
    const log = t.logs.create(ESCROW);
    const asked = t.approvals.ask(ESCROW, "Press Send", 30, log, {
      url: "https://books.toscrape.com/contact",
      shot: Buffer.from("jpeg"),
    });
    const j = (await (await t.app.request(`/jobs/${ESCROW}/steps`, { headers: auth })).json()) as {
      waiting: { id: string; what: string; url: string; expiresAt: number; shot: string }[];
    };
    const w = j.waiting[0];
    expect(w).toMatchObject({ what: "Press Send", url: "https://books.toscrape.com/contact" });
    expect(w?.expiresAt).toBeGreaterThan(Date.now());
    expect(w?.shot).toMatch(new RegExp(`^/jobs/${ESCROW}/steps/\\d+/shot$`));
    expect((await t.app.request(w?.shot as string, { headers: auth })).status).toBe(200);
    t.approvals.answer(ESCROW, w?.id as string, false);
    expect(await asked).toBe("declined");
  });
});

describe("Browse: what it saw is the buyer's alone", () => {
  const setupPrivate = () => {
    const t = setup();
    privateJob(t, { status: "delivered", deliveredTx: "0xtx", confirmation: "Quiet Fog, £12.50" });
    t.logs.create(ESCROW).add({ type: "step", label: "Click" }, Buffer.from("jpeg"));
    t.results.set(ESCROW, ok);
    return t;
  };
  const paths = ["/steps", "/steps/1/shot", "/result"];

  it("refuses the steps, screenshots and result without the token, or with a wrong one", async () => {
    const t = setupPrivate();
    for (const p of paths) {
      const none = await t.app.request(`/jobs/${ESCROW}${p}`);
      expect(none.status).toBe(401);
      const text = await none.text();
      expect(text).not.toContain("Quiet Fog");
      expect(JSON.parse(text)).toMatchObject({ status: "delivered", deliveredTx: "0xtx" });
      const wrong = await t.app.request(`/jobs/${ESCROW}${p}`, {
        headers: { authorization: `Bearer ${"0".repeat(64)}` },
      });
      expect(wrong.status).toBe(401);
      expect(
        (await t.app.request(`/jobs/${ESCROW}${p}`, { headers: { authorization: "Bearer x" } }))
          .status,
      ).toBe(401);
      expect((await t.app.request(`/jobs/${ESCROW}${p}`, { headers: auth })).status).toBe(200);
    }
  });

  it("gives a job without a token (an old one) no private reads, not even to a guess", async () => {
    const t = setup();
    t.jobs.set(ESCROW, { escrowId: ESCROW, status: "delivered" } as never);
    t.results.set(ESCROW, ok);
    for (const p of paths)
      expect((await t.app.request(`/jobs/${ESCROW}${p}`, { headers: auth })).status).toBe(401);
  });

  it("shows a stranger only the status on the job page, and the owner all of it", async () => {
    const t = setupPrivate();
    const pub = (await (await t.app.request(`/jobs/${ESCROW}`)).json()) as Record<string, unknown>;
    expect(pub).toEqual({ escrowId: ESCROW, status: "delivered", deliveredTx: "0xtx" });
    const own = (await (
      await t.app.request(`/jobs/${ESCROW}`, { headers: auth })
    ).json()) as Record<string, unknown>;
    expect(own.confirmation).toBe("Quiet Fog, £12.50");
    expect(own.readTokenHash).toBeUndefined();
  });
});

describe("Browse: the paid job", () => {
  const job = {
    escrowId: ESCROW,
    quoteKey: `0x${"cd".repeat(32)}`,
    task: "t1",
    guest: {},
    status: "held",
    startsAt: 0,
  };
  const prep = (t: ReturnType<typeof setup>) => {
    t.quotes.set(job.quoteKey, {
      key: job.quoteKey,
      task: "t1",
      domains: ["books.toscrape.com"],
    } as never);
    t.jobs.set(ESCROW, { ...job, readTokenHash: READ.hash } as never);
  };

  it("delivers a finished job, committing to the result's hash", async () => {
    const t = setup();
    prep(t);
    await t.worker.process(ESCROW);
    expect(t.registry.markDelivered).toHaveBeenCalledWith(
      agent,
      ESCROW,
      keccak256(toHex(`browse-${"ab".repeat(16)}`)),
    );
    expect(t.jobs.get(ESCROW)).toMatchObject({
      status: "delivered",
      confirmation: "Quiet Fog, £12.50",
    });
    expect(
      (
        (await (
          await t.app.request(`/jobs/${ESCROW}/result`, { headers: auth })
        ).json()) as BrowseResult
      ).answer,
    ).toBe("Quiet Fog, £12.50");
  });

  it("refunds a job it had to hand back, and never runs the browser twice for one job", async () => {
    const t = setup(async () => ({
      ...ok,
      success: false,
      answer: "Handed back",
      stoppedFor: { kind: "login", reason: "this needs a login: passwords are never entered" },
    }));
    prep(t);
    await t.worker.process(ESCROW);
    expect(t.registry.refund).toHaveBeenCalled();
    expect(t.jobs.get(ESCROW)).toMatchObject({ status: "refunded" });
    expect(t.jobs.get(ESCROW)?.note).toMatch(/needs a login/);
    // A retry (say the refund call had hiccupped) finds the stored outcome.
    t.jobs.set(ESCROW, job as never);
    await t.worker.process(ESCROW);
    expect(t.runFn).toHaveBeenCalledTimes(1);
  });
});
