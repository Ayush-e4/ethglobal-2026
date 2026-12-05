import { randomBytes } from "node:crypto";
import { signOffer } from "@app/records";
import { checkForm, type Offer, parseUsdc } from "@app/shared";
import type { Hex, LocalAccount } from "viem";
import type { JsonStore } from "../store";
import { BROWSE_FORM, type BrowseConfig } from "./config";
import { parseDomains, urlProblem } from "./policy";
import type { BrowseQuote } from "./types";

const QUOTE_SECONDS = 600;

/**
 * Checks a filled form and offers the job: what it will do, where it may go, and its limits,
 * signed with the agent's key. Free; the fee is only paid to book. A job it could never do
 * (a bad address, a private one) is refused here, before anything is paid.
 */
export async function makeBrowseQuote(
  d: {
    agent: LocalAccount;
    quotes: JsonStore<BrowseQuote>;
    config: Pick<BrowseConfig, "feeUsd" | "limits">;
    allowPrivate?: boolean;
  },
  input: { task: string; query: Record<string, string | undefined> },
): Promise<{ ok: true; quote: BrowseQuote } | { ok: false; issues: string[] }> {
  const filled = checkForm(BROWSE_FORM, input.query, { coerce: true });
  if (!filled.ok) return { ok: false, issues: filled.problems };
  const v = filled.values as {
    goal: string;
    startUrl: string;
    allowedDomains?: string;
    data?: string;
    allowSubmit?: boolean;
  };
  let host: string;
  try {
    host = new URL(v.startUrl).hostname;
  } catch {
    return { ok: false, issues: ["startUrl must be a web address"] };
  }
  if (!d.allowPrivate && !v.startUrl.startsWith("https://"))
    return { ok: false, issues: ["startUrl must start with https://"] };
  const domains = parseDomains(v.allowedDomains || host, { allowPrivate: d.allowPrivate });
  if (!domains)
    return {
      ok: false,
      issues: ["allowedDomains must be one to eight public sites, like example.com"],
    };
  const where = urlProblem(v.startUrl, domains, { allowPrivate: d.allowPrivate });
  if (where) return { ok: false, issues: [`startUrl: ${where.reason}`] };

  const label = host.replace(/^www\./, "");
  const stored: BrowseQuote = {
    key: `0x${randomBytes(32).toString("hex")}` as Hex,
    task: input.task,
    goal: v.goal,
    startUrl: v.startUrl,
    domains,
    data: v.data,
    allowSubmit: v.allowSubmit === true,
    feeUnits: parseUsdc(d.config.feeUsd.replace("$", "")).toString(),
    expiresAtMs: Date.now() + QUOTE_SECONDS * 1000,
    summary: `Browse ${label}: ${v.goal}`.slice(0, 300),
  };
  const sig = await signOffer(d.agent, toOffer(stored, d.config.limits), input.task);
  const signed = { ...stored, sig };
  d.quotes.set(signed.key, signed);
  return { ok: true, quote: signed };
}

/** The quote as the market sees it: the goal, where it may go and what it will never do. */
export function toOffer(q: BrowseQuote, limits: BrowseConfig["limits"]): Offer {
  return {
    key: q.key,
    sig: q.sig,
    expiresAt: Math.floor(q.expiresAtMs / 1000),
    title: `Browse ${q.domains.join(", ")}`.slice(0, 120),
    tag: "Live browser",
    subtitle: q.goal.slice(0, 160),
    summary: q.summary,
    feeUnits: q.feeUnits,
    details: [
      `Only: ${q.domains.join(", ")}`.slice(0, 120),
      `At most ${limits.maxSteps} steps, ${Math.round(limits.maxSeconds / 60)} min`,
      q.allowSubmit ? "May submit forms you asked for" : "Asks you before submitting anything",
      "Never logs in, pays or solves CAPTCHAs",
      "You can watch every step",
    ],
  };
}
