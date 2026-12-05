import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import type { LoggedEvent, StepEvent } from "./types";

const ID = /^0x[0-9a-fA-F]{64}$/;

/** One job's progress: every step the buyer can watch, in order, as it happens. */
export class JobLog {
  private events: (LoggedEvent & { shot?: boolean })[];
  private readonly listeners = new Set<(e: LoggedEvent & { shot?: boolean }) => void>();

  constructor(
    readonly id: string,
    private readonly dir: string,
  ) {
    mkdirSync(this.dir, { recursive: true });
    const file = `${this.dir}/${id}.jsonl`;
    this.events = existsSync(file)
      ? readFileSync(file, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
  }

  /** Adds an event; a screenshot is kept as a small JPEG, for a short while (see sweep). */
  add(e: StepEvent, shot?: Buffer): number {
    const seq = this.events.length + 1;
    const logged = { ...e, seq, at: Date.now(), ...(shot ? { shot: true } : {}) };
    if (shot) {
      mkdirSync(`${this.dir}/${this.id}`, { recursive: true });
      writeFileSync(`${this.dir}/${this.id}/${seq}.jpg`, shot);
    }
    appendFileSync(`${this.dir}/${this.id}.jsonl`, `${JSON.stringify(logged)}\n`);
    this.events.push(logged);
    for (const l of this.listeners) l(logged);
    return seq;
  }

  read(after = 0) {
    return { events: this.events.filter((e) => e.seq > after), done: this.isDone() };
  }
  isDone() {
    const last = this.events.at(-1)?.type;
    return last === "result" || last === "error";
  }
  subscribe(fn: (e: LoggedEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  shotPath(seq: number) {
    const p = `${this.dir}/${this.id}/${seq}.jpg`;
    return Number.isInteger(seq) && existsSync(p) ? p : null;
  }
}

/** All the jobs' logs, in a data folder. Screenshots are short-lived: gone after `shotMinutes`. */
export class StepLogs {
  private readonly open = new Map<string, JobLog>();
  constructor(
    private readonly dir: string,
    private readonly shotMinutes = 60,
  ) {}

  get(id: string): JobLog | null {
    if (!ID.test(id)) return null;
    const key = id.toLowerCase();
    const have = this.open.get(key);
    if (have) return have;
    if (!existsSync(`${this.dir}/${key}.jsonl`)) return null;
    return this.create(key);
  }

  create(id: string): JobLog {
    const key = id.toLowerCase();
    const log = this.open.get(key) ?? new JobLog(key, this.dir);
    this.open.set(key, log);
    return log;
  }

  /** Deletes screenshots older than the limit (the step text stays). Returns how many folders went. */
  sweep(now = Date.now()): number {
    let n = 0;
    if (!existsSync(this.dir)) return 0;
    for (const name of readdirSync(this.dir)) {
      const p = `${this.dir}/${name}`;
      if (!ID.test(name) || !statSync(p).isDirectory()) continue;
      if (now - statSync(p).mtimeMs > this.shotMinutes * 60_000) {
        rmSync(p, { recursive: true, force: true });
        n++;
      }
    }
    return n;
  }
}
