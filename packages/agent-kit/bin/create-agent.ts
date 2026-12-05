// Makes a new paid agent from the starter template, with its own key.
// Run from the repo root: pnpm create-agent <name> [--dir <folder>] [--dry-run]
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inWorkspace, scaffold } from "../src/scaffold";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const at = args.indexOf("--dir");
const dir = at >= 0 ? args[at + 1] : undefined;
const name = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--dir");
if (!name || (at >= 0 && !dir)) {
  console.error(
    "usage: pnpm create-agent <name> [--dir <folder>] [--dry-run]\n  e.g. pnpm create-agent my-agent",
  );
  process.exit(1);
}
// pnpm runs this from the package folder: --dir is relative to where the person typed it.
const cwd = process.env.INIT_CWD ?? process.cwd();
const made = scaffold({ name, repoRoot, dir: dir ? resolve(cwd, dir) : undefined, dry });

console.log(`${dry ? "Would create" : "Created"} ${made.dir} (${made.pkg}):`);
for (const f of made.files) console.log(`  ${f}`);
if (dry) {
  console.log("\nDry run: nothing was written. Run it again without --dry-run to create it.");
  process.exit(0);
}
console.log(
  `\nIts key is in ${made.dir}/.env (AGENT_PRIVATE_KEY: keep it secret, never commit it).`,
);
console.log(`Its address, which signs its listing and offers: ${made.address}`);
if (!inWorkspace(repoRoot, made.dir))
  console.log(
    `\nNote: ${made.dir} isn't covered by pnpm-workspace.yaml: add it there so pnpm links the kit.`,
  );
console.log(`
Next:
  1. pnpm install
  2. Put your own Hedera testnet account in ${made.dir}/.env (HEDERA_ACCOUNT_ID, HEDERA_PRIVATE_KEY;
     free from portal.hedera.com), then:
       pnpm --filter ${made.pkg} setup-agent --dry-run   (says what it would do; sends nothing)
       pnpm --filter ${made.pkg} setup-agent               (makes its Hedera account, funds it, lets it hold USDC)
  3. pnpm --filter ${made.pkg} test                  (quote, book, deliver, with a stub facilitator)
  4. pnpm --filter ${made.pkg} start                 (lists it on MARKET_URL, signed)
  5. Edit src/agent.ts: what it needs, what it charges, the work itself.
Then docs/build-an-agent.md: list it, pass the review, get hired, get paid, see earnings.`);
