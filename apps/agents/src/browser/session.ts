import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { hostIsPublic } from "./netguard";
import { privateProblem, type Stop, typeProblem, urlProblem } from "./policy";
import { ELEMENT_AT_JS, FOCUSED_JS, SNAPSHOT_JS } from "./snapshot";
import type { PageElement, PageFacts, PointerAction } from "./types";

/** A guardrail said stop: the runner hands the job back with this reason. */
export class GuardStop extends Error {
  constructor(readonly stop: Stop) {
    super(stop.reason);
  }
}

export interface Where {
  tag: string;
  type: string;
  name: string;
  submits: boolean;
  sensitive: boolean;
  href?: string;
}
export interface Focused extends Omit<Where, "submits" | "href"> {
  inForm: boolean;
  postForm: boolean;
}

const KEYS = new Set([
  "Enter",
  "Tab",
  "Escape",
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "PageDown",
  "PageUp",
  "Backspace",
  "Space",
  "Home",
  "End",
  "Shift",
]);
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return ""; // not an address: refused
  }
};
const VIEWPORT = { width: 1024, height: 768 };

/** One Chromium for the whole agent; every job gets its own fresh context (no shared cookies). */
export class BrowserHost {
  private browser: Browser | null = null;
  constructor(
    private readonly o: {
      executablePath?: string;
      headless?: boolean;
      allowPrivate?: boolean;
    } = {},
  ) {}

  private async ready(): Promise<Browser> {
    if (!this.browser?.isConnected()) {
      this.browser = await chromium.launch({
        headless: this.o.headless ?? true,
        executablePath: this.o.executablePath,
        // In a container we run as root, where Chromium's own sandbox can't start; the container is the sandbox.
        args: ["--disable-dev-shm-usage", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])],
      });
    }
    return this.browser;
  }

  async session(domains: string[]): Promise<BrowseSession> {
    const context = await (await this.ready()).newContext({
      viewport: VIEWPORT,
      acceptDownloads: false,
      serviceWorkers: "block",
      permissions: [],
      locale: "en-US",
    });
    const s = new BrowseSession(context, domains, { allowPrivate: this.o.allowPrivate });
    await s.open();
    return s;
  }

  async close() {
    await this.browser?.close().catch(() => {});
    this.browser = null;
  }
}

/**
 * One job's browser: a fresh context, closed at the end. Every address it asks for, including
 * each redirect and every frame, goes through the allow-list in a request hook, so a page can't
 * send it elsewhere; and after each action the page's address is checked again.
 */
export class BrowseSession {
  private page: Page;
  private refused: Stop[] = [];

  constructor(
    private readonly context: BrowserContext,
    private readonly domains: string[],
    private readonly o: { allowPrivate?: boolean },
  ) {
    this.page = undefined as unknown as Page;
    context.route("**/*", async (route) => {
      const req = route.request();
      const url = req.url();
      if (/^(data|blob):/.test(url)) return route.continue();
      // Pages (and frames) only to listed sites; images, scripts and the like may come from a CDN,
      // but never from a private address.
      let problem = req.isNavigationRequest()
        ? urlProblem(url, this.domains, this.o)
        : privateProblem(url, this.o);
      // A name that looks public can resolve to a private address: check what it resolves to, for
      // every request (each redirect and subresource too), not only the first navigation.
      if (!problem && !this.o.allowPrivate && !(await hostIsPublic(hostOf(url))))
        problem = {
          kind: "private_network",
          reason: "that address resolves to a private or local network",
        };
      if (problem) {
        if (req.isNavigationRequest() && req.frame() === this.page?.mainFrame())
          this.refused.push(problem);
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });
    context.on("page", (p) => {
      this.page = p; // a link that opens a tab: carry on there (it went through the same hook)
      p.on("dialog", (d) => void d.dismiss().catch(() => {}));
    });
  }

  async open(): Promise<void> {
    this.page = await this.context.newPage();
  }

  get url() {
    return this.page.url();
  }

  /** Addresses it refused to open since last asked (a link out of the allowed sites, a redirect). */
  takeRefusals(): Stop[] {
    const r = this.refused;
    this.refused = [];
    return r;
  }

  /** The page itself must be on an allowed site, whatever happened to get there. */
  private checkLocation() {
    const here = this.page.url();
    const p = here === "about:blank" ? null : urlProblem(here, this.domains, this.o);
    if (p) throw new GuardStop(p);
  }

  private async settle() {
    await this.page.waitForLoadState("domcontentloaded", { timeout: 6000 }).catch(() => {});
    await this.page.waitForTimeout(500);
    this.checkLocation();
  }

  async goto(url: string) {
    const p = urlProblem(url, this.domains, this.o);
    if (p) throw new GuardStop(p);
    await this.page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch((e) => {
      if (!this.refused.length) throw e; // a refused address is not a failure
    });
    await this.settle();
  }

  async facts(): Promise<PageFacts> {
    return (await this.page.evaluate(SNAPSHOT_JS)) as PageFacts;
  }

  async where(x: number, y: number): Promise<Where | null> {
    return (await this.page.evaluate(ELEMENT_AT_JS(x, y))) as Where | null;
  }

  async focused(): Promise<Focused | null> {
    return (await this.page.evaluate(FOCUSED_JS)) as Focused | null;
  }

  async screenshot(): Promise<Buffer> {
    return await this.page.screenshot({ type: "jpeg", quality: 45, timeout: 8000 });
  }

  private ref(ref: string) {
    if (!/^e\d{1,3}$/.test(ref)) throw new Error(`no such element ${ref}`);
    return this.page.locator(`[data-sk-ref="${ref}"]`).first();
  }

  async click(ref: string) {
    await this.ref(ref).click({ timeout: 5000 });
    await this.settle();
  }

  async type(el: PageElement, text: string) {
    const p = typeProblem(el, text);
    if (p) throw new GuardStop(p);
    await this.ref(el.ref).fill(text.slice(0, 500), { timeout: 5000 });
  }

  async select(ref: string, value: string) {
    const loc = this.ref(ref);
    await loc
      .selectOption({ label: value }, { timeout: 5000 })
      .catch(() => loc.selectOption(value, { timeout: 5000 }));
  }

  async press(key: string) {
    if (!KEYS.has(key)) throw new Error(`key ${key} is not allowed`);
    await this.page.keyboard.press(key);
    await this.settle();
  }

  async scroll(direction: "up" | "down") {
    await this.page.mouse.wheel(0, direction === "down" ? 600 : -600);
    await this.page.waitForTimeout(250);
  }

  /** The computer tool's raw actions. The runner has already checked what they would hit. */
  async pointer(a: PointerAction) {
    switch (a.type) {
      case "click":
        await this.page.mouse.click(a.x, a.y);
        return this.settle();
      case "double_click":
        await this.page.mouse.dblclick(a.x, a.y);
        return this.settle();
      case "scroll":
        await this.page.mouse.move(a.x, a.y);
        await this.page.mouse.wheel(a.dx, a.dy);
        return void (await this.page.waitForTimeout(250));
      case "type": {
        const f = await this.focused();
        const p = typeProblem(f ?? { sensitive: false, name: "" }, a.text);
        if (p) throw new GuardStop(p);
        return await this.page.keyboard.type(a.text.slice(0, 500));
      }
      case "keypress": {
        const keys = a.keys.map((k) => (k === " " ? "Space" : k));
        if (!keys.every((k) => KEYS.has(k)))
          throw new Error(`keys ${keys.join("+")} are not allowed`);
        for (const k of keys) await this.page.keyboard.press(k);
        return this.settle();
      }
      case "wait":
        return void (await this.page.waitForTimeout(1500));
      default:
        return; // move, drag, screenshot: nothing to do for what we allow
    }
  }

  async close() {
    await this.context.close().catch(() => {});
  }
}
