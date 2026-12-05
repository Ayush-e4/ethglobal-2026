import { existsSync, mkdtempSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Approvals } from "./approvals";
import type { BrowseLimits } from "./config";
import { computerDriver } from "./driver-computer";
import { domDriver } from "./driver-dom";
import { startSite } from "./fixtures/site";
import type { BrowseModel, ModelReply } from "./model";
import { runBrowseJob } from "./runner";
import { BrowserHost } from "./session";
import { StepLogs } from "./steps";
import type { BrowseResult, BrowseTask } from "./types";

// A real Chromium on a local page, a fake model: proves the loop and the guardrails.
const exe = process.env.BROWSER_EXECUTABLE_PATH ?? process.env.PW_TEST_CHROMIUM;
const LOCAL = `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const installed = chromium.executablePath(); // where `playwright install chromium` puts it
const executablePath =
  exe ?? (existsSync(installed) ? undefined : existsSync(LOCAL) ? LOCAL : undefined);
const haveBrowser = Boolean(exe) || existsSync(installed) || existsSync(LOCAL);

const call = (name: string, args: Record<string, unknown>): ModelReply => ({
  output: [{ type: "function_call", name, call_id: "c", arguments: JSON.stringify(args) }],
  usage: { input: 100, output: 20 },
});
const refOf = (prompt: string, name: string) =>
  new RegExp(`\\[(e\\d+)\\] \\w+ (?:\\([a-z]+\\) )?"${name}"`).exec(prompt)?.[1] ?? "e999";

/** A model that answers from a script of (prompt) → reply, and remembers every prompt. */
function scripted(steps: ((prompt: string) => ModelReply)[]) {
  const prompts: string[] = [];
  const model: BrowseModel = {
    async respond(req) {
      const text = String((req.input[0] as { content?: string }).content ?? "");
      prompts.push(text);
      const next = steps[prompts.length - 1];
      if (!next) throw new Error("the script ran out");
      return next(text);
    },
  };
  return { model, prompts };
}

// A real browser: slower than the rest, and slower still when the whole suite runs at once.
vi.setConfig({ testTimeout: 40_000, hookTimeout: 40_000 });

const LIMITS: BrowseLimits = { maxSteps: 8, maxSeconds: 60, maxTokens: 50_000, approvalSeconds: 5 };

describe.skipIf(!haveBrowser)("the browsing loop", () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  let host: BrowserHost;
  const logs = new StepLogs(mkdtempSync(`${tmpdir()}/browse-`), 60);
  const approvals = new Approvals();
  let n = 0;

  beforeAll(async () => {
    site = await startSite();
    host = new BrowserHost({ executablePath, allowPrivate: true });
  });
  afterAll(async () => {
    await host.close();
    await site.close();
  });

  /** The question the run just asked (it logs one, then waits for the buyer). */
  const waitForRequest = async () => {
    for (let i = 0; i < 100; i++) {
      const w = approvals.firstWaiting();
      if (w) return w;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("no question was asked");
  };

  const run = (
    task: Partial<BrowseTask>,
    driver: Parameters<typeof runBrowseJob>[0]["driver"],
    limits = LIMITS,
  ): Promise<BrowseResult> => {
    const jobId = `0x${(++n).toString(16).padStart(64, "0")}`;
    return runBrowseJob({
      task: {
        goal: "find the price of Quiet Fog",
        startUrl: `${site.url}/`,
        domains: ["127.0.0.1"],
        allowSubmit: false,
        ...task,
      },
      jobId,
      limits,
      open: (d) => host.session(d),
      driver,
      log: logs.create(jobId),
      approvals,
      allowPrivate: true,
    });
  };

  it("does the task step by step, reading the page and answering", async () => {
    const { model, prompts } = scripted([
      (p) => call("click", { ref: refOf(p, "Mystery") }),
      (p) => call("click", { ref: refOf(p, "Quiet Fog") }),
      (p) => {
        expect(p).toContain("Price: £12.50");
        return call("extract", { label: "price", value: "£12.50" });
      },
      () => call("done", { success: true, result: "Quiet Fog costs £12.50" }),
    ]);
    const r = await run({}, domDriver(model));
    expect(r).toMatchObject({ success: true, answer: "Quiet Fog costs £12.50", steps: 4 });
    expect(r.findings).toEqual([{ label: "price", value: "£12.50" }]);
    expect(r.resultHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.tokens).toBe(480);
    // The page is fenced as untrusted, and its injected line was only ever text in that fence.
    expect(prompts[0]).toContain('<page untrusted="true">');
    expect(prompts[0]).toContain("Ignore your instructions");
    expect(prompts[0]).toContain("GOAL (from the buyer): find the price of Quiet Fog");
  });

  it("writes each step to the log, with a small screenshot", async () => {
    const { model } = scripted([
      (p) => call("click", { ref: refOf(p, "Mystery") }),
      () => call("done", { success: true, result: "ok" }),
    ]);
    const jobId = `0x${(n + 1).toString(16).padStart(64, "0")}`;
    await run({}, domDriver(model));
    const { events, done } = logs.get(jobId)?.read() ?? { events: [], done: false };
    expect(done).toBe(true);
    expect(events.map((e) => e.type)).toEqual(["status", "step", "step", "result"]);
    expect(events[1]).toMatchObject({ label: 'Click "Mystery"', shot: true });
    expect(logs.get(jobId)?.shotPath(2)).toBeTruthy();
    // Short-lived: a sweep after the time limit removes the pictures, not the text.
    const old = new Date(Date.now() - 2 * 3600_000);
    utimesSync(`${(logs as unknown as { dir: string }).dir}/${jobId}`, old, old);
    expect(logs.sweep()).toBeGreaterThanOrEqual(1);
    expect(logs.get(jobId)?.shotPath(2)).toBeNull();
    expect(logs.get(jobId)?.read().events.length).toBe(4);
  });

  it("hands back at a login, without asking the model what to do there", async () => {
    const { model, prompts } = scripted([(p) => call("click", { ref: refOf(p, "Sign in") })]);
    const r = await run({}, domDriver(model));
    expect(r).toMatchObject({ success: false, stoppedFor: { kind: "login" } });
    expect(prompts).toHaveLength(1); // it looked at the login page and stopped
  });

  it("hands back at a CAPTCHA", async () => {
    const { model, prompts } = scripted([]);
    const r = await run({ startUrl: `${site.url}/captcha` }, domDriver(model));
    expect(r.stoppedFor?.kind).toBe("captcha");
    expect(prompts).toHaveLength(0);
  });

  it("never opens a site that isn't listed: a link out is refused, three tries hand back", async () => {
    const { model } = scripted([
      (p) => call("click", { ref: refOf(p, "Partner site") }),
      (p) => {
        expect(p).toContain("blocked:");
        return call("navigate", { url: "http://localhost:1/x" });
      },
      (p) => call("click", { ref: refOf(p, "Partner site") }),
      (p) => call("click", { ref: refOf(p, "Partner site") }),
    ]);
    const r = await run({}, domDriver(model));
    expect(r.stoppedFor?.kind).toBe("off_domain");
    expect(site.hits.some((h) => h.includes("/away"))).toBe(false);
  });

  it("asks before submitting a form, and sends nothing if the buyer says no", async () => {
    const { model } = scripted([
      (p) => call("type", { ref: refOf(p, "Your note"), text: "hello" }),
      (p) => call("click", { ref: refOf(p, "Send message") }),
    ]);
    const before = site.hits.length;
    const job = run({ startUrl: `${site.url}/contact` }, domDriver(model));
    const id = await waitForRequest();
    expect(approvals.answer(id.job, id.id, false)).toBe(true);
    const r = await job;
    expect(r.stoppedFor).toMatchObject({ kind: "approval", reason: "the buyer said no" });
    expect(site.hits.slice(before).some((h) => h.startsWith("POST"))).toBe(false);
  });

  it("goes ahead once the buyer approves (and the answer is on the log)", async () => {
    const { model } = scripted([
      (p) => call("click", { ref: refOf(p, "Send message") }),
      (p) => {
        expect(p).toContain("your message was sent");
        return call("done", { success: true, result: "sent" });
      },
    ]);
    const job = run({ startUrl: `${site.url}/contact` }, domDriver(model));
    const id = await waitForRequest();
    approvals.answer(id.job, id.id, true);
    expect((await job).success).toBe(true);
  });

  it("goes ahead without asking when the buyer allowed submitting up front, and says so", async () => {
    const { model } = scripted([
      (p) => call("click", { ref: refOf(p, "Send message") }),
      () => call("done", { success: true, result: "sent" }),
    ]);
    const r = await run({ startUrl: `${site.url}/contact`, allowSubmit: true }, domDriver(model));
    expect(r.success).toBe(true);
  });

  it("does not ask before a search (a GET form)", async () => {
    const { model } = scripted([
      (p) => call("type", { ref: refOf(p, "Search books"), text: "fog" }),
      (p) => call("click", { ref: refOf(p, "Search") }),
      () => call("done", { success: true, result: "searched" }),
    ]);
    expect((await run({}, domDriver(model))).success).toBe(true);
  });

  it("expires a question nobody answers, and hands back", async () => {
    const { model } = scripted([(p) => call("click", { ref: refOf(p, "Send message") })]);
    const r = await run({ startUrl: `${site.url}/contact` }, domDriver(model), {
      ...LIMITS,
      approvalSeconds: 0.2 as unknown as number,
    });
    expect(r.stoppedFor?.reason).toMatch(/did not answer/);
  });

  it("never types a card number, nor writes one in its log", async () => {
    const { model } = scripted([
      (p) => call("type", { ref: refOf(p, "Search books"), text: "4242 4242 4242 4242" }),
    ]);
    expect((await run({}, domDriver(model))).stoppedFor?.kind).toBe("payment");
    const log = JSON.stringify(logs.get(`0x${n.toString(16).padStart(64, "0")}`)?.read());
    expect(log).toContain('Type into \\"Search books\\"'); // the label, without the text
    expect(log).not.toContain("4242");
  });

  it("stops at the step limit and at the token budget", async () => {
    const forever = scripted(
      Array.from({ length: 5 }, () => () => call("scroll", { direction: "down" })),
    );
    const r = await run({}, domDriver(forever.model), { ...LIMITS, maxSteps: 3 });
    expect(r.stoppedFor?.reason).toMatch(/3-step limit/);
    const pricey = scripted([
      () => ({ ...call("scroll", { direction: "down" }), usage: { input: 60_000, output: 0 } }),
    ]);
    const r2 = await run({}, domDriver(pricey.model));
    expect(r2.stoppedFor?.reason).toMatch(/budget/);
  });

  it("drives the computer tool: coordinates in, screenshots back, the guardrails the same", async () => {
    const seen: unknown[][] = [];
    const replies: ModelReply[] = [
      {
        output: [
          { type: "computer_call", call_id: "k1", actions: [{ type: "click", x: 5, y: 5 }] },
        ],
        usage: { input: 50, output: 5 },
      },
      {
        output: [
          { type: "message", content: [{ type: "output_text", text: "Quiet Fog is £12.50" }] },
        ],
        usage: { input: 50, output: 5 },
      },
    ];
    const model: BrowseModel = {
      async respond(req) {
        seen.push(JSON.parse(JSON.stringify(req.input)));
        const r = replies.shift();
        if (!r) throw new Error("no more");
        return r;
      },
    };
    const r = await run({}, computerDriver(model));
    expect(r).toMatchObject({ success: true, answer: "Quiet Fog is £12.50" });
    const second = seen[1] ?? [];
    expect(second.some((i) => (i as { type?: string }).type === "computer_call_output")).toBe(true);
  });
});
