import { describe, expect, it } from "vitest";
import {
  hideTyped,
  hostAllowed,
  isPrivateHost,
  looksLikeCardNumber,
  needsApproval,
  pageStop,
  parseDomains,
  typeProblem,
  urlProblem,
} from "./policy";
import type { PageElement, PageFacts } from "./types";

const el = (o: Partial<PageElement> = {}): PageElement => ({
  ref: "e1",
  tag: "input",
  role: "textbox",
  name: "Email",
  submits: false,
  sensitive: false,
  inView: true,
  ...o,
});
const page = (o: Partial<PageFacts> = {}): PageFacts => ({
  url: "https://shop.example.com/",
  title: "Shop",
  text: "Welcome",
  hasPassword: false,
  hasCaptcha: false,
  hasCardField: false,
  elements: [],
  ...o,
});

describe("allow-list", () => {
  it("parses sites from addresses and lists, and refuses bad or private ones", () => {
    expect(parseDomains("https://www.Books.toscrape.com/x, example.org")).toEqual([
      "books.toscrape.com",
      "example.org",
    ]);
    expect(parseDomains("localhost")).toBeNull();
    expect(parseDomains("10.0.0.1")).toBeNull();
    expect(parseDomains("not a site!")).toBeNull();
    expect(parseDomains("")).toBeNull();
  });

  it("allows a listed site and its subdomains, not look-alikes", () => {
    expect(hostAllowed("www.example.com", ["example.com"])).toBe(true);
    expect(hostAllowed("shop.example.com", ["example.com"])).toBe(true);
    expect(hostAllowed("evilexample.com", ["example.com"])).toBe(false);
    expect(hostAllowed("example.com.evil.io", ["example.com"])).toBe(false);
  });

  it("re-checks every address: off-list, private, metadata, non-web", () => {
    const d = ["example.com"];
    expect(urlProblem("https://example.com/a", d)).toBeNull();
    expect(urlProblem("https://other.org/", d)?.kind).toBe("off_domain");
    expect(urlProblem("http://169.254.169.254/latest", d)?.kind).toBe("private_network");
    expect(urlProblem("http://localhost:8787/", d)?.kind).toBe("private_network");
    expect(urlProblem("file:///etc/passwd", d)?.kind).toBe("off_domain");
    expect(urlProblem("javascript:alert(1)", d)?.kind).toBe("off_domain");
    expect(isPrivateHost("192.168.1.5")).toBe(true);
    expect(isPrivateHost("93.184.216.34")).toBe(false);
  });
});

describe("hand back", () => {
  it("stops at a CAPTCHA, a login, a payment", () => {
    expect(pageStop(page({ hasCaptcha: true }))?.kind).toBe("captcha");
    expect(pageStop(page({ text: "Please verify you are human to continue" }))?.kind).toBe(
      "captcha",
    );
    expect(pageStop(page({ hasPassword: true }))?.kind).toBe("login");
    expect(
      pageStop(page({ url: "https://x.com/login", elements: [el({ name: "Email" })] }))?.kind,
    ).toBe("login");
    expect(pageStop(page({ hasCardField: true }))?.kind).toBe("payment");
    expect(pageStop(page({ url: "https://x.com/checkout/", elements: [el()] }))?.kind).toBe(
      "payment",
    );
  });

  it("lets an ordinary page through, even one that mentions login in its text", () => {
    expect(pageStop(page({ text: "Log in to see more, or keep browsing" }))).toBeNull();
  });
});

describe("typing and sending", () => {
  it("never types into a sensitive field or a card number", () => {
    expect(typeProblem(el({ sensitive: true, name: "Password" }), "hunter2")).not.toBeNull();
    expect(typeProblem(el(), "4242 4242 4242 4242")).not.toBeNull();
    expect(looksLikeCardNumber("4111111111111112")).toBe(false);
    expect(typeProblem(el(), "tomorrow at 9, 2 people")).toBeNull();
  });

  it("keeps secrets, card and account numbers out of the step labels", () => {
    expect(hideTyped(el({ sensitive: true, name: "Password" }), "hunter2")).toBe(true);
    expect(hideTyped(el({ name: "Notes" }), "4242 4242 4242 4242")).toBe(true); // a card number
    expect(hideTyped(el({ name: "PIN" }), "1234")).toBe(true);
    expect(hideTyped(el({ name: "Verification code" }), "839201")).toBe(true);
    expect(hideTyped(el({ name: "Account" }), "acct 0012-3456-789")).toBe(true); // 9+ digits
    expect(hideTyped(null, "anything")).toBe(true); // a field it can't see: say nothing
    expect(hideTyped(el({ name: "Search" }), "mystery books")).toBe(false);
    expect(hideTyped(el({ name: "Date" }), "2026-12-20")).toBe(false);
  });

  it("asks before anything that sends, not before a search", () => {
    expect(needsApproval(el({ tag: "button", name: "Search" }))).toBe(false);
    expect(needsApproval(el({ tag: "button", name: "Send message" }))).toBe(true);
    expect(needsApproval(el({ tag: "button", name: "Go", submits: true }))).toBe(true);
    expect(needsApproval(el({ tag: "a", name: "Next page" }))).toBe(false);
  });
});
