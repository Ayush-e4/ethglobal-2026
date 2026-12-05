import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/** Not copied from the template: what it grows when you work in it. */
const SKIP = new Set(["node_modules", ".data", ".env", "dist", ".turbo"]);
const NAME = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/;

/** "my-agent" → "My Agent": the name it lists under (change it in src/agent.ts). */
export const displayName = (name: string) =>
  name
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((f) => {
    if (SKIP.has(f)) return [];
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, base) : [relative(base, p)];
  });
}

export interface Scaffolded {
  dir: string;
  pkg: string; // the package name: pnpm --filter <pkg>
  files: string[]; // relative to dir, `.env` included
  address: string | null; // the agent's address (null in a dry run: the key is made on create)
}

/**
 * Copies `templates/agent-starter` to a new agent: renames the package and the agent, points its
 * paths at the repo, and makes its key (written to its `.env`, mode 600, never printed). Sends
 * nothing anywhere. `dry`: touches nothing, reports what it would create.
 */
export function scaffold(o: {
  name: string;
  repoRoot: string;
  dir?: string; // default <repoRoot>/agents/<name>
  dry?: boolean;
}): Scaffolded {
  if (!NAME.test(o.name))
    throw new Error(
      `"${o.name}" isn't a good agent name: 3 to 32 lowercase letters, digits or dashes, starting with a letter (my-agent)`,
    );
  const template = join(o.repoRoot, "templates", "agent-starter");
  if (!existsSync(template)) throw new Error(`no template at ${template}: run it from the repo`);
  const dir = resolve(o.dir ?? join(o.repoRoot, "agents", o.name));
  if (existsSync(dir) && readdirSync(dir).length > 0)
    throw new Error(`${dir} already exists and isn't empty`);
  const pkg = `@agents/${o.name}`;
  const up = relative(dir, o.repoRoot).split(sep).join("/") || ".";
  const files = [...walk(template), ".env"].sort();
  if (o.dry) return { dir, pkg, files, address: null };

  const key = generatePrivateKey();
  for (const f of files.filter((x) => x !== ".env")) {
    let text = readFileSync(join(template, f), "utf8");
    // The template sits two levels under the repo root; the new agent may sit deeper or higher.
    if (f === "package.json" || f === "tsconfig.json") text = text.replaceAll("../../", `${up}/`);
    if (f === "package.json") text = text.replace("@agents/agent-starter", pkg);
    if (f === "src/agent.ts")
      text = text.replace('name: "Digest"', `name: "${displayName(o.name)}"`);
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  const example = readFileSync(join(template, ".env.example"), "utf8");
  writeFileSync(
    join(dir, ".env"),
    example.replace("AGENT_PRIVATE_KEY=", `AGENT_PRIVATE_KEY=${key}`),
  );
  chmodSync(join(dir, ".env"), 0o600);
  return { dir, pkg, files, address: privateKeyToAccount(key).address };
}

/** Whether pnpm links an agent in this folder (the workspace globs): else it needs adding. */
export function inWorkspace(repoRoot: string, dir: string): boolean {
  const yaml = readFileSync(join(repoRoot, "pnpm-workspace.yaml"), "utf8");
  const rel = relative(repoRoot, dir).split(sep).join("/");
  return [...yaml.matchAll(/^\s*-\s*([\w./*-]+)\s*$/gm)].some(([, glob]) => {
    const g = glob as string;
    return g.endsWith("/*") ? dirname(rel) === g.slice(0, -2) : rel === g;
  });
}
