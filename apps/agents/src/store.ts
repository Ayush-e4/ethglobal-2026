import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Quotes: unpaid ones are dropped an hour after they expire (a paid job still needs its own). */
export const quoteLimits = <Q extends { expiresAtMs: number }>(): StoreLimits<Q> => ({
  expired: (q) => q.expiresAtMs + 3_600_000 < Date.now(),
  max: 3000,
});

/**
 * A small durable map, kept in a JSON file and rewritten atomically (write, then rename), so a
 * crash never leaves half a file. Enough for one agent's quotes and jobs; restarts resume from it.
 */
export interface StoreLimits<T> {
  /** Entries that are no longer needed: dropped whenever something is written. */
  expired?(v: T): boolean;
  /** At most this many entries (the file is rewritten whole on every write): oldest go first. */
  max?: number;
}

export class JsonStore<T> {
  private items: Record<string, T>;

  constructor(
    private readonly path: string,
    private readonly limits: StoreLimits<T> = {},
  ) {
    this.items = existsSync(path)
      ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, T>)
      : {};
  }

  get(id: string): T | undefined {
    return this.items[id];
  }

  all(): [string, T][] {
    return Object.entries(this.items);
  }

  delete(id: string): void {
    delete this.items[id];
    this.write();
  }

  set(id: string, value: T): void {
    this.items[id] = value;
    this.prune(id);
    this.write();
  }

  /** Drops what is expired, then the oldest beyond `max` (never the entry just written). */
  private prune(keep: string): void {
    const { expired, max } = this.limits;
    if (expired)
      for (const [k, v] of Object.entries(this.items))
        if (k !== keep && expired(v)) delete this.items[k];
    if (max === undefined) return;
    const keys = Object.keys(this.items);
    for (const k of keys) {
      if (keys.length <= max) break;
      if (k === keep) continue;
      delete this.items[k];
      keys.splice(keys.indexOf(k), 1);
    }
  }

  private write(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify(this.items, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2),
    );
    renameSync(tmp, this.path);
  }
}
