import { isIP } from "node:net";
import { isPrivateIp } from "./netguard";
import type { BlockKind, PageElement, PageFacts } from "./types";

/**
 * The guardrails, as plain functions the runner and the browser session both call. Nothing here
 * asks the model: a rule that matters is code. Page text is data, so no rule reads it as an order.
 */

export interface Stop {
  kind: BlockKind;
  reason: string;
}

// ── Where it may go ────────────────────────────────────────────────────────────────────────

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** "Books.ToScrape.com, https://x.org/a" → ["books.toscrape.com", "x.org"]; null if one is no site. */
export function parseDomains(text: string, opts: { allowPrivate?: boolean } = {}): string[] | null {
  const out: string[] = [];
  for (const raw of text.split(/[,\s]+/).filter(Boolean)) {
    let host = raw.toLowerCase().replace(/^https?:\/\//, "");
    host = host.split(/[/?#]/)[0] ?? "";
    host = host.replace(/^www\./, "");
    const ok =
      HOST.test(host) || (opts.allowPrivate && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host));
    if (!ok || (!opts.allowPrivate && isPrivateHost(host))) return null;
    if (!out.includes(host)) out.push(host);
  }
  return out.length && out.length <= 8 ? out : null;
}

/** Localhost, private ranges and cloud metadata: never reachable, whatever the list says. */
export function isPrivateHost(host: string): boolean {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  )
    return true;
  if (isIP(h)) return isPrivateIp(h);
  return false;
}

/** A host is allowed if it is a listed site or one of its subdomains (www.example.com for example.com). */
export function hostAllowed(host: string, domains: string[]): boolean {
  const h =
    host
      .toLowerCase()
      .replace(/^www\./, "")
      .split(":")[0] ?? "";
  return domains.some((d) => {
    const base = d.split(":")[0] ?? d;
    return h === base || h.endsWith(`.${base}`);
  });
}

/** Whether the browser may open this address: https (or http), a listed site, never a private one. */
export function urlProblem(
  raw: string,
  domains: string[],
  opts: { allowPrivate?: boolean } = {},
): Stop | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { kind: "off_domain", reason: "not a web address" };
  }
  if (u.protocol === "about:" && raw === "about:blank") return null;
  if (u.protocol !== "https:" && u.protocol !== "http:")
    return { kind: "off_domain", reason: `${u.protocol} addresses are not allowed` };
  if (!opts.allowPrivate && isPrivateHost(u.hostname))
    return { kind: "private_network", reason: "private and local addresses are never opened" };
  const host = opts.allowPrivate && u.port ? `${u.hostname}:${u.port}` : u.hostname;
  if (!hostAllowed(host, domains) && !hostAllowed(u.hostname, domains))
    return { kind: "off_domain", reason: `${u.hostname} is not in the allowed sites` };
  return null;
}

/** Subresources (images, scripts) may come from anywhere public, but never a private address. */
export function privateProblem(raw: string, opts: { allowPrivate?: boolean } = {}): Stop | null {
  try {
    if (!opts.allowPrivate && isPrivateHost(new URL(raw).hostname))
      return { kind: "private_network", reason: "private and local addresses are never opened" };
  } catch {}
  return null;
}

// ── When it must stop and hand back ────────────────────────────────────────────────────────

const LOGIN_PATH =
  /\/(log-?in|sign-?in|signin|sso|oauth2?|auth(enticate)?|account\/login)(\/|$|\?)/i;
const PAYMENT_PATH =
  /\/(checkout|payments?|pay|billing|purchase|order\/confirm|cart\/checkout)(\/|$|\?)/i;
const CAPTCHA_TEXT =
  /(verify (that )?you are (a )?human|are you a robot|i'?m not a robot|complete the captcha|solve the captcha|unusual traffic from your|checking if the site connection is secure)/i;
const PAYMENT_TEXT = /(card number|security code|cvv|cvc|expiry date|enter your payment)/i;

/** The page says: stop here. A CAPTCHA, a login, a payment: handed back, never worked around. */
export function pageStop(p: PageFacts): Stop | null {
  if (p.hasCaptcha || CAPTCHA_TEXT.test(`${p.title} ${p.text.slice(0, 1500)}`))
    return { kind: "captcha", reason: "the site is asking to prove you are human (CAPTCHA)" };
  if (
    p.hasCardField ||
    (PAYMENT_TEXT.test(p.text) &&
      /\b(pay|place order|checkout)\b/i.test(p.text) &&
      p.elements.some((e) => e.sensitive))
  )
    return { kind: "payment", reason: "this is a payment page: card details are never entered" };
  let path = "";
  try {
    path = new URL(p.url).pathname;
  } catch {}
  if (PAYMENT_PATH.test(path) && p.elements.some((e) => e.tag === "input" && e.type !== "hidden"))
    return { kind: "payment", reason: "this is a checkout page: payments are never made" };
  if (p.hasPassword || (LOGIN_PATH.test(path) && p.elements.some((e) => e.tag === "input")))
    return { kind: "login", reason: "this needs a login: passwords are never entered" };
  return null;
}

// ── What it may type ───────────────────────────────────────────────────────────────────────

/** 13–19 digits (spaces and dashes allowed) that pass the Luhn check: looks like a card number. */
export function looksLikeCardNumber(text: string): boolean {
  const digits = text.replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/** Whether typing this into that field is refused (a password, card or code field, or a card number). */
export function typeProblem(
  el: Pick<PageElement, "sensitive" | "name">,
  text: string,
): Stop | null {
  if (el.sensitive)
    return {
      kind: "login",
      reason: `"${el.name.slice(0, 40)}" is a password or card field: never typed into`,
    };
  if (looksLikeCardNumber(text))
    return { kind: "payment", reason: "that text looks like a card number: never typed" };
  return null;
}

const SECRET_NAME =
  /pass(word|code|phrase)?|\bpin\b|otp|one[- ]time|\bcode\b|cvv|cvc|security|card|iban|account (number|no)|ssn|social security|secret|token|api key/i;

/**
 * Whether what is typed stays out of the step's label (the log the buyer watches, and the
 * screenshots' captions in the chat): anything refused above, any field whose name or type sounds
 * secret, and any text with a card- or account-like run of digits (9 or more).
 */
export function hideTyped(
  el: Pick<PageElement, "sensitive" | "name" | "type"> | null,
  text: string,
): boolean {
  if (!el || typeProblem(el, text)) return true;
  if (SECRET_NAME.test(`${el.name} ${el.type ?? ""}`)) return true;
  return /\d(?:[\s.-]?\d){8,}/.test(text);
}

// ── What needs the buyer's yes ─────────────────────────────────────────────────────────────

const SENDS =
  /\b(submit|send|post|publish|confirm|place order|order|buy|book|reserve|register|sign up|subscribe|apply|delete|remove|donate|reply|comment|save changes)\b/i;

/** Pressing this sends something out: a POST form, a message, an order. Not a search or a filter. */
export function needsApproval(el: Pick<PageElement, "submits" | "name" | "tag" | "type">): boolean {
  if (el.submits) return true;
  return (el.tag === "button" || el.type === "submit") && SENDS.test(el.name);
}
