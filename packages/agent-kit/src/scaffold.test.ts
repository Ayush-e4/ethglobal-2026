import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { inWorkspace, scaffold } from "./scaffold";

const repoRoot = resolve(import.meta.dirname, "../../..");
const tmp = () => join(mkdtempSync(`${tmpdir()}/scaffold-`), "my-agent");

describe("the scaffolder", () => {
  it("a dry run lists what it would create and writes nothing", () => {
    const dir = tmp();
    const r = scaffold({ name: "my-agent", repoRoot, dir, dry: true });
    expect(r.files).toEqual(
      expect.arrayContaining([".env", "package.json", "src/agent.ts", "src/agent.test.ts"]),
    );
    expect(r.address).toBeNull();
    expect(existsSync(dir)).toBe(false);
  });

  it("copies the template, names it, and makes a key only the .env holds", () => {
    const dir = tmp();
    const r = scaffold({ name: "my-agent", repoRoot, dir });
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    expect(pkg.name).toBe("@agents/my-agent");
    expect(readFileSync(join(dir, "src/agent.ts"), "utf8")).toContain('name: "My Agent"');
    const env = readFileSync(join(dir, ".env"), "utf8");
    expect(env).toMatch(/^AGENT_PRIVATE_KEY=0x[0-9a-f]{64}$/m);
    expect(statSync(join(dir, ".env")).mode & 0o777).toBe(0o600);
    expect(r.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    // never copies what the template grows (a .env of its own, node_modules, data)
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
    // its paths to the repo are right from where it sits (here: outside the repo, so absolute-ish)
    expect(pkg.scripts["setup-agent"]).toContain("/packages/agent-kit/bin/setup-agent.ts");
    expect(readFileSync(join(dir, "tsconfig.json"), "utf8")).toContain("/tsconfig.base.json");
  });

  it("each agent gets its own key, and refuses a folder that is in use or a bad name", () => {
    const a = scaffold({ name: "agent-a", repoRoot, dir: tmp() });
    const b = scaffold({ name: "agent-b", repoRoot, dir: tmp() });
    expect(a.address).not.toBe(b.address);
    const taken = tmp();
    scaffold({ name: "my-agent", repoRoot, dir: taken });
    expect(() => scaffold({ name: "my-agent", repoRoot, dir: taken })).toThrow(/already exists/);
    for (const bad of ["", "A", "My Agent", "../x", "9lives", "a"])
      expect(() => scaffold({ name: bad, repoRoot, dir: tmp(), dry: true }), bad).toThrow(
        /isn't a good agent name/,
      );
  });

  it("knows which folders the workspace links", () => {
    expect(inWorkspace(repoRoot, join(repoRoot, "agents", "my-agent"))).toBe(true);
    expect(inWorkspace(repoRoot, join(repoRoot, "elsewhere", "my-agent"))).toBe(false);
  });
});
