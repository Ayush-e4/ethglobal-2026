// A smoke test for the browser agent with the REAL model (gpt-6-luna): no chain, no payment, no
// market. It opens a real Chromium, runs one task and prints each step. Needs OPENAI_API_KEY
// (this calls OpenAI and costs a few cents). Not run by `pnpm test`.
//
//   BROWSER_DRIVER=dom      pnpm --filter @app/agents browse-smoke "<goal>" <https://start.url> [domains]
//   BROWSER_DRIVER=computer pnpm --filter @app/agents browse-smoke "<goal>" <https://start.url> [domains]
//
// Example (a public practice site with no bot wall):
//   pnpm --filter @app/agents browse-smoke \
//     "Find the cheapest book in the Mystery category and tell me its title and price" \
//     https://books.toscrape.com/
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { Approvals } from "../src/browser/approvals";
import { loadBrowseConfig } from "../src/browser/config";
import { makeDriver } from "../src/browser/drivers";
import { openAiModel } from "../src/browser/model";
import { parseDomains } from "../src/browser/policy";
import { runBrowseJob } from "../src/browser/runner";
import { BrowserHost } from "../src/browser/session";
import { StepLogs } from "../src/browser/steps";

const [goal, startUrl, domainsArg] = process.argv.slice(2);
if (!goal || !startUrl)
  throw new Error('usage: browse-smoke "<goal>" <https://start.url> [domains]');
const driver = process.env.BROWSER_DRIVER === "computer" ? "computer" : "dom";
// No keys of its own are needed here: the smoke test never touches Hedera.
const c = loadBrowseConfig({
  BROWSE_PRIVATE_KEY: `0x${"11".repeat(32)}`,
  BROWSE_ACCOUNT_ID: "0.0.1",
  MANDATE_REGISTRY_ID: "0.0.1",
  ...process.env,
  BROWSER_DRIVER: driver,
});
const domains = parseDomains(domainsArg || new URL(startUrl).hostname);
if (!domains) throw new Error("bad domains");

const logs = new StepLogs(mkdtempSync(`${tmpdir()}/browse-smoke-`), 5);
const jobId = `0x${"5e".repeat(32)}`;
const log = logs.create(jobId);
log.subscribe((e) => console.log(`#${e.seq} ${e.type}`, JSON.stringify(e).slice(0, 200)));
const host = new BrowserHost({
  executablePath: c.executablePath,
  headless: process.env.HEADED !== "1",
});
try {
  const r = await runBrowseJob({
    task: { goal, startUrl, domains, allowSubmit: false },
    jobId,
    limits: c.limits,
    open: (d) => host.session(d),
    driver: makeDriver(driver, openAiModel(c.openAiKey)),
    log,
    approvals: new Approvals(), // nobody answers: any submit is handed back after the wait
  });
  console.log(
    `\n${driver} driver: ${r.success ? "DONE" : "HANDED BACK"} in ${r.steps} steps, ${r.tokens} tokens`,
  );
  console.log(r.answer, r.stoppedFor ? `(${r.stoppedFor.kind})` : "");
} finally {
  await host.close();
}
