import { createHash } from "node:crypto";
import type { Approvals } from "./approvals";
import type { BrowseLimits } from "./config";
import type { Driver } from "./driver";
import { hideTyped, needsApproval, pageStop, type Stop, urlProblem } from "./policy";
import { type BrowseSession, GuardStop } from "./session";
import type { JobLog } from "./steps";
import type {
  BrowseAction,
  BrowseResult,
  BrowseTask,
  PageElement,
  PageFacts,
  PointerAction,
} from "./types";

export interface RunDeps {
  task: BrowseTask;
  jobId: string;
  limits: BrowseLimits;
  open: (domains: string[]) => Promise<BrowseSession>; // a fresh context for this job
  driver: Driver;
  log: JobLog;
  approvals: Approvals;
  allowPrivate?: boolean; // tests against a local page only
  now?: () => number;
}

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const MAX_REFUSALS = 3;

/**
 * Does one browsing job to the end, inside the limits: at most `maxSteps` steps, `maxSeconds`
 * of wall time (waiting for the buyer's answer doesn't count), `maxTokens` of model use. Every
 * action passes the guardrails (policy.ts) before it touches the page, whichever driver chose
 * it. It hands back (success false, with what stopped it) rather than push past a login, a
 * payment, a CAPTCHA, a refused address, a "no" from the buyer, or a limit.
 */
export async function runBrowseJob(d: RunDeps): Promise<BrowseResult> {
  const now = d.now ?? Date.now;
  const { task, limits, log } = d;
  const t0 = now();
  let waited = 0; // ms spent waiting for the buyer
  let tokens = 0;
  let steps = 0;
  let refusals = 0;
  const history: string[] = [];
  const findings: { label: string; value: string }[] = [];
  const session = await d.open(task.domains);
  const finish = (
    r: Omit<BrowseResult, "steps" | "tokens" | "findings" | "resultHash" | "finalUrl">,
  ) => {
    const body = { ...r, steps, tokens, findings, finalUrl: safeUrl(session) };
    const resultHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    log.add({ type: "result", success: r.success, text: r.answer.slice(0, 500) });
    return { ...body, resultHash };
  };
  const handBack = (s: Stop) => {
    log.add({ type: "blocked", reason: s.reason, kind: s.kind });
    return finish({
      success: false,
      answer: `Handed back: ${s.reason}.`,
      stoppedFor: s,
    });
  };

  /** The buyer's yes, before anything is sent. Throws a hand-back if it isn't given. */
  const gate = async (what: string, url: string) => {
    if (task.allowSubmit) {
      log.add({ type: "approval", id: "pre", decision: "pre-approved" });
      return;
    }
    const t = now();
    // The page as it is now, so the buyer sees what they are agreeing to.
    const shot = await session.screenshot().catch(() => undefined);
    const decision = await d.approvals.ask(d.jobId, what, limits.approvalSeconds, log, {
      url,
      shot,
    });
    waited += now() - t;
    if (decision !== "approved")
      throw new GuardStop({
        kind: "approval",
        reason: decision === "declined" ? "the buyer said no" : "the buyer did not answer in time",
      });
  };

  const element = (facts: PageFacts, ref: string): PageElement | null =>
    facts.elements.find((e) => e.ref === ref) ?? null;

  const describe = async (a: BrowseAction, facts: PageFacts): Promise<string> => {
    switch (a.kind) {
      case "click":
        return `Click "${short(element(facts, a.ref)?.name ?? a.ref)}"`;
      case "type": {
        const e = element(facts, a.ref);
        return hideTyped(e, a.text) // never a secret, a card or an account number in the log
          ? `Type into "${short(e?.name ?? a.ref)}"`
          : `Type "${short(a.text, 40)}" into "${short(e?.name ?? a.ref)}"`;
      }
      case "select":
        return `Choose "${short(a.value, 40)}" in "${short(element(facts, a.ref)?.name ?? a.ref)}"`;
      case "press":
        return `Press ${a.key}`;
      case "scroll":
        return `Scroll ${a.direction}`;
      case "navigate":
        return `Open ${short(a.url, 80)}`;
      case "extract":
        return `Note ${a.label}: ${short(a.value, 80)}`;
      case "pointer":
        return await describePointer(a.action);
      case "done":
        return "Finish";
      case "handback":
        return "Hand the task back";
    }
  };
  const describePointer = async (p: PointerAction) => {
    if (p.type === "click" || p.type === "double_click") {
      const w = await session.where(p.x, p.y);
      return `${p.type === "click" ? "Click" : "Double-click"} "${short(w?.name || w?.tag || "the page")}"`;
    }
    if (p.type === "type") return "Type text";
    if (p.type === "keypress") return `Press ${p.keys.join("+")}`;
    if (p.type === "scroll") return p.dy < 0 ? "Scroll up" : "Scroll down";
    return p.type === "wait" ? "Wait" : "Look at the page";
  };

  /** Does one action (after its checks). Returns what to tell the model; null means the job ended. */
  const act = async (a: BrowseAction, facts: PageFacts) => {
    switch (a.kind) {
      case "click": {
        const e = element(facts, a.ref);
        if (!e) return `there is no element ${a.ref} on this page`;
        if (needsApproval(e)) await gate(`Press "${short(e.name)}" on ${facts.url}`, facts.url);
        await session.click(a.ref);
        return "clicked";
      }
      case "type": {
        const e = element(facts, a.ref);
        if (!e) return `there is no element ${a.ref} on this page`;
        await session.type(e, a.text); // refuses secrets and card numbers
        return "typed";
      }
      case "select": {
        await session.select(a.ref, a.value);
        return "chosen";
      }
      case "press": {
        if (a.key === "Enter" && (await session.focused())?.postForm)
          await gate(`Submit the form on ${facts.url} (Enter)`, facts.url);
        await session.press(a.key);
        return "pressed";
      }
      case "scroll":
        await session.scroll(a.direction);
        return "scrolled";
      case "navigate": {
        const p = urlProblem(a.url, task.domains, { allowPrivate: d.allowPrivate });
        if (p) return `refused: ${p.reason}`;
        await session.goto(a.url);
        return "opened";
      }
      case "extract":
        if (findings.length < 20) findings.push({ label: a.label, value: a.value });
        log.add({ type: "extract", label: a.label, value: a.value });
        return "noted";
      case "pointer": {
        const p = a.action;
        if (p.type === "click" || p.type === "double_click") {
          const w = await session.where(p.x, p.y);
          if (w && needsApproval({ ...w, name: w.name }))
            await gate(`Press "${short(w.name)}" on ${facts.url}`, facts.url);
        } else if (
          p.type === "keypress" &&
          p.keys.includes("Enter") &&
          (await session.focused())?.postForm
        ) {
          await gate(`Submit the form on ${facts.url} (Enter)`, facts.url);
        }
        await session.pointer(p);
        return "done";
      }
      default:
        return "";
    }
  };

  try {
    log.add({ type: "status", text: `Opening ${task.startUrl}` });
    await session.goto(task.startUrl);
    const first = session.takeRefusals()[0];
    if (first) throw new GuardStop(first);

    for (;;) {
      const used = now() - t0 - waited;
      if (steps >= limits.maxSteps)
        return handBack({ kind: "limit", reason: `reached the ${limits.maxSteps}-step limit` });
      if (used > limits.maxSeconds * 1000)
        return handBack({ kind: "limit", reason: `ran past ${limits.maxSeconds} seconds` });
      if (tokens > limits.maxTokens)
        return handBack({ kind: "limit", reason: "used up its model budget for this job" });

      const facts = await session.facts();
      const shot = await session.screenshot();
      const halt = pageStop(facts);
      if (halt) {
        log.add(
          {
            type: "step",
            label: `Looked at ${short(facts.title || facts.url, 60)}`,
            url: facts.url,
          },
          shot,
        );
        return handBack(halt);
      }
      steps++;
      const decision = await d.driver.next(
        { task, step: steps, maxSteps: limits.maxSteps, facts, shot, history, findings },
        AbortSignal.timeout(Math.max(5000, limits.maxSeconds * 1000 - used)),
      );
      tokens += decision.tokens;

      let first = true;
      for (const a of decision.actions) {
        const label = await describe(a, facts);
        if (a.kind === "done") {
          log.add({ type: "step", label: "Finish", url: facts.url }, shot);
          return finish({ success: a.success, answer: a.result });
        }
        if (a.kind === "handback") {
          log.add({ type: "step", label: "Hand the task back", url: facts.url }, shot);
          return handBack({ kind: "needs_you", reason: a.reason || "it could not go on" });
        }
        log.add({ type: "step", label, url: facts.url }, first ? shot : undefined);
        first = false;
        const out = await act(a, facts);
        const refused = session.takeRefusals();
        refusals += refused.length;
        history.push(`${steps}. ${label} → ${refused[0] ? `blocked: ${refused[0].reason}` : out}`);
        if (refusals >= MAX_REFUSALS)
          return handBack(
            refused[0] ?? { kind: "off_domain", reason: "kept trying to leave the allowed sites" },
          );
      }
    }
  } catch (e) {
    if (e instanceof GuardStop) return handBack(e.stop);
    log.add({ type: "error", message: e instanceof Error ? e.message.slice(0, 200) : "failed" });
    throw e;
  } finally {
    await session.close();
  }
}

function safeUrl(s: BrowseSession): string | undefined {
  try {
    const u = new URL(s.url);
    return `${u.origin}${u.pathname}`; // never the query: it may carry what was typed
  } catch {
    return undefined;
  }
}
