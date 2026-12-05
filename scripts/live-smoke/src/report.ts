export interface Result {
  name: string;
  ok: boolean;
  ms: number;
  /** Something to click: a HashScan transaction, a page. */
  link?: string;
  /** Why it failed, or one fact worth printing when it passed. */
  note?: string;
  /** Left out on purpose (an opt-in path not asked for): shown, never failing. */
  skipped?: boolean;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - s.length));

/** The run as a compact table: check, status, time, and a link or the reason. */
export function table(results: Result[]): string {
  const rows = results.map((r) => [
    r.name,
    r.skipped ? "skip" : r.ok ? "ok" : "FAIL",
    r.skipped ? "-" : `${(r.ms / 1000).toFixed(1)}s`,
    clip(r.link ?? r.note ?? "", 90),
  ]);
  const head = ["check", "result", "time", "link / note"];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) =>
    cells
      .map((c, i) => pad(c, widths[i] ?? 0))
      .join("  ")
      .trimEnd();
  const out = [line(head), line(widths.map((w) => "-".repeat(w))), ...rows.map(line)];
  // A failure's reason is the most useful thing in the output: print it in full.
  for (const r of results)
    if (!r.ok && !r.skipped && r.note) out.push("", `FAIL ${r.name}: ${r.note}`);
  return out.join("\n");
}

export interface Summary {
  ok: boolean;
  passed: number;
  failed: number;
  skipped: number;
}

export function summarize(results: Result[]): Summary {
  const failed = results.filter((r) => !r.ok && !r.skipped).length;
  const skipped = results.filter((r) => r.skipped).length;
  return { ok: failed === 0, passed: results.length - failed - skipped, failed, skipped };
}

/** The process exit code: 0 when nothing failed, 1 otherwise. */
export const exitCode = (results: Result[]) => (summarize(results).ok ? 0 : 1);

export function json(baseUrl: string, results: Result[]): string {
  return JSON.stringify({ baseUrl, ...summarize(results), results }, null, 2);
}

/** Runs one check: its time is measured and a throw becomes a failure with its message. */
export async function timed(
  name: string,
  fn: () => Promise<Pick<Result, "link" | "note"> | undefined>,
): Promise<Result> {
  const t = Date.now();
  try {
    const r = (await fn()) ?? {};
    return { name, ok: true, ms: Date.now() - t, ...r };
  } catch (err) {
    return {
      name,
      ok: false,
      ms: Date.now() - t,
      note: err instanceof Error ? err.message : String(err),
    };
  }
}
