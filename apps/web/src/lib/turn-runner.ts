import { ApiError } from "./errors";
import type { Frame, Outgoing } from "./stream";
import { isOpen, type TurnInfo, type TurnState } from "./turns";

/**
 * Follows every turn this screen cares about, whatever happens to the connection: the POST that
 * sent a message streams its turn; if it drops, or the phone locks, the turn's log is read again
 * from the last event we have (`after=`), with backoff. Events carry their seq, so one replayed
 * after a reconnect is never applied twice. Old servers (no `turn` event) work as before: a
 * dropped stream is reported, and the screen recovers the saved reply.
 */

export interface RunnerDeps {
  post: (msg: Outgoing, signal: AbortSignal) => AsyncGenerator<Frame>;
  events: (turnId: string, after: number, signal: AbortSignal) => AsyncGenerator<Frame>;
  list: () => Promise<TurnInfo[] | null>;
  stop: (turnId: string) => Promise<TurnState | null>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  backoff: (attempt: number) => number;
}

/** How a turn ended for this screen. */
export type Outcome =
  | { how: "done" } // its end arrived (done, error, or its final state)
  | { how: "settled"; state: TurnState } // it ended out of sight: the saved reply is the truth
  | { how: "lost" } // an old server's stream dropped: the reply is still being saved
  | { how: "failed"; error: ApiError }; // never sent

export interface RunnerHooks {
  frame: (key: string, frame: Frame) => void;
  ended: (key: string, outcome: Outcome) => void;
  reconnecting: (key: string, on: boolean) => void;
  mode: (mode: "turns" | "legacy") => void;
  stopFailed?: (key: string) => void; // the stop request itself didn't go through
}

interface Follower {
  key: string;
  turnId?: string;
  lastSeq: number;
  ended: boolean;
  cancelWanted: boolean; // cancel pressed before the server said which turn it is
  conn: AbortController | null;
  wake: AbortController | null; // cuts a backoff wait short
  following: boolean;
  kick: boolean; // reconnect now (the tab came back), no backoff
}

export class TurnRunner {
  mode: "unknown" | "turns" | "legacy" = "unknown";
  private all = new Map<string, Follower>();
  private disposed = false;

  constructor(
    private deps: RunnerDeps,
    private hooks: RunnerHooks,
  ) {}

  setMode(mode: "turns" | "legacy") {
    if (this.mode === mode) return;
    this.mode = mode;
    this.hooks.mode(mode);
  }

  get size() {
    return this.all.size;
  }
  has(key: string) {
    return this.all.has(key);
  }
  turnIdOf(key: string) {
    return this.all.get(key)?.turnId;
  }
  follows(turnId: string) {
    return [...this.all.values()].some((f) => f.turnId === turnId);
  }
  /** Every turn we follow has its id (no POST is waiting to hear which turn it started). */
  allNamed() {
    return [...this.all.values()].every((f) => f.turnId);
  }

  private add(key: string, turnId?: string, lastSeq = 0): Follower {
    const f: Follower = {
      key,
      turnId,
      lastSeq,
      ended: false,
      cancelWanted: false,
      conn: null,
      wake: null,
      following: false,
      kick: false,
    };
    this.all.set(key, f);
    return f;
  }

  private finish(f: Follower, outcome: Outcome) {
    if (this.all.get(f.key) !== f) return;
    f.ended = true;
    this.all.delete(f.key);
    if (!this.disposed) this.hooks.ended(f.key, outcome);
  }

  /** A new frame: skipped if we have it already; otherwise noted, then handed on. */
  private take(f: Follower, frame: Frame) {
    if (frame.seq !== null) {
      if (frame.seq <= f.lastSeq) return;
      f.lastSeq = frame.seq;
    }
    const e = frame.event;
    if (e.type === "turn") {
      this.setMode("turns");
      f.turnId = e.id;
      if (f.cancelWanted && isOpen(e.state)) {
        f.cancelWanted = false;
        void this.stopNow(f);
      }
    } else if (this.mode === "unknown") this.setMode("legacy");
    this.hooks.frame(f.key, frame);
    if (e.type === "done" || e.type === "error" || (e.type === "turn" && !isOpen(e.state)))
      f.ended = true;
  }

  /**
   * Sends a message and follows its turn to the end. A POST that drops before the server named
   * its turn is sent again with the same clientId (it attaches to the same turn), on a server
   * that has turns; an old server's dropped stream is reported as lost.
   */
  async send(key: string, msg: Outgoing) {
    const f = this.add(key);
    for (let tries = 0; ; tries++) {
      f.conn = new AbortController();
      try {
        for await (const frame of this.deps.post(msg, f.conn.signal)) this.take(f, frame);
        if (f.ended) return this.finish(f, { how: "done" });
        throw new Error("closed early");
      } catch (err) {
        if (this.disposed || this.all.get(key) !== f) return;
        if (f.ended) return this.finish(f, { how: "done" });
        if (err instanceof ApiError && !f.turnId)
          return this.finish(f, { how: "failed", error: err });
        if (f.turnId) return this.follow(f);
        if (this.mode !== "turns" || tries >= 3) return this.finish(f, { how: "lost" });
        await this.deps.sleep(this.deps.backoff(tries));
      }
    }
  }

  /** Follows a turn someone else started (another tab, Telegram, before a reload). */
  attach(key: string, turnId: string, lastSeq = 0) {
    if (this.all.has(key) || this.follows(turnId)) return;
    void this.follow(this.add(key, turnId, lastSeq));
  }

  private async follow(f: Follower) {
    if (f.following || f.ended || !f.turnId) return;
    f.following = true;
    f.kick = false;
    const turnId = f.turnId;
    let attempt = 0;
    let outcome: Outcome | null = null;
    while (!f.ended && !this.disposed && !outcome) {
      f.conn = new AbortController();
      try {
        let got = 0;
        for await (const frame of this.deps.events(turnId, f.lastSeq, f.conn.signal)) {
          if (attempt) this.hooks.reconnecting(f.key, false);
          attempt = 0;
          got++;
          this.take(f, frame);
        }
        if (f.ended) break;
        // It closed without an end: still going (a proxy cut it), or over out of sight?
        const t = (await this.deps.list())?.find((x) => x.id === turnId);
        if (!t || !isOpen(t.state)) outcome = { how: "settled", state: t?.state ?? "done" };
        else if (!got) throw new Error("closed at once"); // don't spin: back off
      } catch (err) {
        if (this.disposed || f.ended) break;
        if (err instanceof ApiError && [401, 403, 404, 410].includes(err.status)) {
          outcome = { how: "settled", state: "done" }; // the log is gone: the saved reply is the truth
          break;
        }
        if (f.kick) {
          f.kick = false;
          continue;
        }
        this.hooks.reconnecting(f.key, true);
        f.wake = new AbortController();
        await this.deps.sleep(this.deps.backoff(attempt++), f.wake.signal);
      }
    }
    if (attempt) this.hooks.reconnecting(f.key, false);
    f.following = false;
    if (this.disposed) return;
    this.finish(f, outcome ?? { how: "done" });
  }

  /** The tab is back (or the phone unlocked): reconnect every turn we follow, from where it was. */
  kickAll() {
    for (const f of this.all.values()) {
      if (!f.turnId || f.ended) continue;
      f.kick = true;
      f.conn?.abort();
      f.wake?.abort();
    }
  }

  private async stopNow(f: Follower) {
    if (!f.turnId) return;
    const state = await this.deps.stop(f.turnId).catch(() => {
      this.hooks.stopFailed?.(f.key);
      return null;
    });
    // The stream brings the end; if it doesn't come (it had already closed), settle it here.
    if (state && !isOpen(state))
      setTimeout(() => {
        if (!f.ended && this.all.get(f.key) === f) {
          f.conn?.abort();
          this.finish(f, { how: "settled", state });
        }
      }, 8000);
  }

  /** Stops a running turn, or drops a queued one (once the server has said which turn it is). */
  stop(key: string) {
    const f = this.all.get(key);
    if (!f) return false;
    if (f.turnId) void this.stopNow(f);
    else f.cancelWanted = true;
    return true;
  }

  dispose() {
    this.disposed = true;
    for (const f of this.all.values()) f.conn?.abort();
    this.all.clear();
  }
}
