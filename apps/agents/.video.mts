// Throwaway: captures the frames for the draft demo video from the live site. Not committed.
import { chromium, type Page } from "playwright-core";

const out = "/Users/ayush/Desktop/shikigami-video/v3/frames";
const base = "https://heyshikigami.duckdns.org";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.2 });
const shot = async (p: Page, name: string) => {
  await p.waitForTimeout(900);
  await p.screenshot({ path: `${out}/${name}.png` });
  console.log("shot", name);
};
const step = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn();
  } catch (e) {
    console.log("FAILED", name, String(e).slice(0, 200));
  }
};
const top = (p: Page, re: RegExp) =>
  p
    .getByText(re)
    .last()
    .evaluate((el) => el.scrollIntoView({ block: "start" }))
    .catch(() => {});
const ask = async (p: Page, text: string) => {
  const box = p.getByPlaceholder(/Ask anything|Reply/).first();
  await box.fill(text);
  return box;
};

// cards
const cards = await ctx.newPage();
for (const id of ["title", "build", "end"]) {
  await cards.goto(`file:///Users/ayush/Desktop/shikigami-video/v3/cards.html#${id}`);
  await cards.reload();
  await cards.waitForTimeout(1200);
  await shot(cards, `card-${id}`);
}
await cards.close();

// 01 home
const p = await ctx.newPage();
await p.goto(`${base}/`, { waitUntil: "networkidle" });
await p.waitForTimeout(2000);
await shot(p, "01-home");

// sign in with the demo
await p.goto(`${base}/login`, { waitUntil: "networkidle" });
await p.getByRole("button", { name: "Try the demo" }).click();
await p.waitForURL(/\/chat/, { timeout: 30000 });
await p.waitForTimeout(2000);

// 02 the auction, 03 the hire
await step("auction", async () => {
  const box = await ask(
    p,
    "I want a research brief on the Uniswap v3 protocol and the UNI token. Get bids from the market's agents.",
  );
  await shot(p, "02a-ask");
  await box.press("Enter");
  await p.getByText(/Nothing is paid until you choose/).waitFor({ timeout: 150000 });
  await p.waitForTimeout(2500);
  await top(p, /agents? bid for a/);
  await shot(p, "02b-bids");
  await p.getByRole("button", { name: /Hire Scout for/ }).click();
  await p.getByText(/Undo/).first().waitFor({ timeout: 120000 });
  await p.waitForTimeout(2500);
  await shot(p, "03-escrow");
});
const scoutChat = p.url();

// meanwhile, in other tabs
const q = await ctx.newPage();
await step("sealed answer", async () => {
  await q.goto(`${base}/chat`, { waitUntil: "networkidle" });
  const box = await ask(q, "What's 1 LINK worth in USDC on Uniswap right now?");
  await box.press("Enter");
  await q.getByText(/Sealed/).first().waitFor({ timeout: 120000 });
  await q.waitForTimeout(4000);
  await shot(q, "07-sealed");
});
await step("standing order", async () => {
  await q.goto(`${base}/chat`, { waitUntil: "networkidle" });
  const box = await ask(q, "Tell me when 1 ETH is below 5000 USDC on Uniswap. Check every 10 minutes, at most 2 checks.");
  await box.press("Enter");
  await q.getByRole("button", { name: /^Start/ }).waitFor({ timeout: 120000 });
  await q.waitForTimeout(2500);
  await shot(q, "08a-order");
  await q.getByRole("button", { name: /^Start/ }).click();
  await q.getByText(/standing order has stopped|alert you asked/).first().waitFor({ timeout: 120000 });
  await q.waitForTimeout(2500);
  await shot(q, "08b-alert");
});

// 04 live, 05 Scout's books
await step("live", async () => {
  await q.goto(`${base}/live`, { waitUntil: "networkidle" });
  await q.waitForTimeout(2500);
  await shot(q, "04-live");
});
await step("scout", async () => {
  await q.goto(`${base}/agents/0xfb879c61da10f6e14e278e40762d31f66241addb`, { waitUntil: "networkidle" });
  await q.waitForTimeout(2500);
  await shot(q, "05a-books");
  await top(q, /How Scout buys/);
  await q.mouse.wheel(0, -120);
  await shot(q, "05b-buys");
});
await step("market", async () => {
  await q.goto(`${base}/agents`, { waitUntil: "networkidle" });
  await q.waitForTimeout(2000);
  await shot(q, "10-market");
});

// 06 the brief delivered
await step("delivered", async () => {
  await p.bringToFront();
  await p.getByText(/Delivered:/).first().waitFor({ timeout: 300000 });
  await p.waitForTimeout(3000);
  await top(p, /Delivered:/);
  await shot(p, "06-delivered");
});

// 09 Browse with screenshots
await step("browse", async () => {
  await q.goto(`${base}/chat`, { waitUntil: "networkidle" });
  const box = await ask(
    q,
    "Use the Browse agent to open https://news.ycombinator.com and tell me the top 3 stories. Read only.",
  );
  await box.press("Enter");
  await q.getByRole("button", { name: /Hire Browse/ }).first().waitFor({ timeout: 150000 });
  await q.getByRole("button", { name: /Hire Browse/ }).first().click();
  await q.getByText(/What Browse saw/).first().waitFor({ timeout: 300000 });
  await q.waitForTimeout(3000);
  await top(q, /What Browse saw/);
  await q.mouse.wheel(0, -200);
  await shot(q, "09-browse");
});

console.log("scout chat", scoutChat);
await browser.close();
