import type { ConciergeEvent } from "@app/shared";
import { type Logged, TURN_LIMITS, type TurnEvent } from "./types";

/**
 * One turn's event log: every event numbered 1..n, kept in memory so a client can resume from
 * the last one it saw, and handed live to whoever follows the turn. Bounded: past `maxEvents` or
 * `maxBytes` the oldest events go, except `turn` events (few, and what a resume starts from), so
 * a resume of a very long turn can skip some; the saved reply in Postgres is the source of truth.
 */
export interface TurnLog {
  append(event: ConciergeEvent): Logged;
  /** The kept events after `after`, in order. */
  since(after: number): Logged[];
  /**
   * The kept events after `after`, and every later one as it's appended (taken in one step, so
   * none is missed or doubled). `stop` ends it.
   */
  follow(after: number, listener: (e: Logged) => void): { backlog: Logged[]; stop: () => void };
  /** The last `turn` event at or before `seq`: where the turn stood for a client at `seq`. */
  stateAt(seq: number): Logged | undefined;
  readonly lastSeq: number;
  readonly watchers: number; // how many follow it now
  readonly bytes: number;
}

export function turnLog(
  maxEvents = TURN_LIMITS.logEvents,
  maxBytes = TURN_LIMITS.logBytes,
): TurnLog {
  const kept: Logged[] = []; // in seq order
  const marks: Logged[] = []; // the `turn` events, never trimmed
  const listeners = new Set<(e: Logged) => void>();
  let seq = 0;
  let bytes = 0;

  const trim = () => {
    let i = 0;
    while ((kept.length > maxEvents || bytes > maxBytes) && i < kept.length) {
      const e = kept[i];
      if (!e || e.event.type === "turn") {
        i++;
        continue;
      }
      kept.splice(i, 1);
      bytes -= e.json.length;
    }
  };

  const since = (after: number) => {
    // Seqs are increasing, so find the first one after `after` by bisection.
    let lo = 0;
    let hi = kept.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((kept[mid]?.seq ?? 0) > after) hi = mid;
      else lo = mid + 1;
    }
    return kept.slice(lo);
  };

  return {
    append(event) {
      const e: Logged = { seq: ++seq, event, json: JSON.stringify(event) };
      kept.push(e);
      bytes += e.json.length;
      if (event.type === "turn") marks.push(e);
      trim();
      for (const l of listeners) {
        try {
          l(e);
        } catch {
          // one follower failing never stops the turn or the others
        }
      }
      return e;
    },
    since,
    follow(after, listener) {
      const backlog = since(after);
      listeners.add(listener);
      return { backlog, stop: () => void listeners.delete(listener) };
    },
    stateAt(at) {
      return marks.findLast((m) => m.seq <= at);
    },
    get lastSeq() {
      return seq;
    },
    get watchers() {
      return listeners.size;
    },
    get bytes() {
      return bytes;
    },
  };
}

/** The `turn` event for a turn's id, state and place in line. */
export const turnEvent = (t: {
  id: string;
  state: TurnEvent["state"];
  position?: number;
}): TurnEvent => ({
  type: "turn",
  id: t.id,
  state: t.state,
  ...(t.state === "queued" && t.position ? { position: t.position } : {}),
});
