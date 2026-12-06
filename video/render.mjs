// Renders the hero loop for the website (apps/web/public/hero) and the demo video (out/).
// Usage: node render.mjs [web|demo|all]   (default: all)
// Set REMOTION_BROWSER to a Chrome/Chromium binary to skip Remotion's own browser download.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

const what = process.argv[2] ?? "all";
const web = "../apps/web/public/hero";
const common = ["--public-dir=../apps/web/public", "--log=error"];
if (process.env.REMOTION_BROWSER)
  common.push(`--browser-executable=${process.env.REMOTION_BROWSER}`);

// Posters render as PNG and are kept as WebP (needs `cwebp`, e.g. `brew install webp`).
function toWebp(png) {
  execFileSync("cwebp", ["-quiet", "-q", "86", png, "-o", png.replace(/\.png$/, ".webp")]);
  rmSync(png);
}

function remotion(...args) {
  console.log("remotion", args.join(" "));
  execFileSync("npx", ["remotion", ...args, ...common], { stdio: "inherit" });
}

// Small files for the page: flat colours compress well, so a high CRF stays crisp.
const h264 = ["--codec=h264", "--crf=26", "--pixel-format=yuv420p", "--muted"];
const vp9 = ["--codec=vp9", "--crf=36", "--muted"];
// The poster and reduced-motion still: the settled moment, with the payout.
const settled = "--frame=228";

if (what === "web" || what === "all") {
  mkdirSync(web, { recursive: true });
  remotion("render", "src/index.ts", "Hero", `${web}/hero.mp4`, ...h264);
  remotion("render", "src/index.ts", "Hero", `${web}/hero.webm`, ...vp9);
  remotion("still", "src/index.ts", "Hero", `${web}/hero-poster.png`, settled);
  toWebp(`${web}/hero-poster.png`);
  remotion("render", "src/index.ts", "HeroPortrait", `${web}/hero-portrait.mp4`, ...h264);
  remotion("render", "src/index.ts", "HeroPortrait", `${web}/hero-portrait.webm`, ...vp9);
  remotion("still", "src/index.ts", "HeroPortrait", `${web}/hero-portrait-poster.png`, settled);
  toWebp(`${web}/hero-portrait-poster.png`);
}
if (what === "demo" || what === "all") {
  mkdirSync("out", { recursive: true });
  remotion(
    "render",
    "src/index.ts",
    "HeroWide",
    "out/hero-1920x1080.mp4",
    "--codec=h264",
    "--crf=18",
    "--muted",
  );
}
