import { writeFileSync } from "node:fs";
import { a2aPath } from "./a2a";
import { type Options, parseArgs, USAGE } from "./args";
import { healthChecks } from "./health";
import { Session } from "./http";
import { browsePath, lookupPath } from "./paid";
import { exitCode, json, type Result, table } from "./report";
import { scoutPath } from "./scout";
import { swapPath, validRecipient } from "./swap";

const skipped = (name: string, note: string): Result => ({
  name,
  ok: true,
  ms: 0,
  skipped: true,
  note,
});

async function run(o: Options, say: (line: string) => void): Promise<Result[]> {
  const results: Result[] = [];
  const add = (r: Result[] | Result) => {
    for (const x of Array.isArray(r) ? r : [r]) {
      results.push(x);
      say(`${x.ok ? "ok  " : "FAIL"} ${x.name}${x.ok ? "" : `: ${x.note}`}`);
    }
  };
  const fresh = () => new Session(o.base);

  say(`Shikigami live smoke test against ${o.base}`);
  add(await healthChecks(o.base));
  if (o.noPaid) add(skipped("paid lookup: Uniswap Price", "--no-paid"));
  else add(await lookupPath(fresh()));

  if (o.a2a) add(await a2aPath(o.base));
  if (o.scout) add(await scoutPath(fresh(), o.base));
  if (o.browse) add(await browsePath(fresh()));
  if (o.swap) {
    if (validRecipient(o.recipient)) add(await swapPath(fresh(), o.recipient, o.sepoliaRpc));
    else
      add({
        name: "swap: needs SMOKE_SWAP_RECIPIENT",
        ok: false,
        ms: 0,
        note: "set SMOKE_SWAP_RECIPIENT to a Sepolia address (0x + 40 hex) to run --swap",
      });
  }
  return results;
}

async function main() {
  const o = parseArgs(process.argv.slice(2), process.env);
  if (o.help || o.unknown.length) {
    if (o.unknown.length) console.error(`Unknown: ${o.unknown.join(" ")}\n`);
    console.log(USAGE);
    process.exit(o.unknown.length ? 2 : 0);
  }
  // With --json only the JSON goes to stdout; progress goes to stderr either way.
  const results = await run(o, (line) => console.error(line));
  if (o.out) writeFileSync(o.out, json(o.base, results));
  console.log(o.json ? json(o.base, results) : `\n${table(results)}`);
  process.exit(exitCode(results));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
