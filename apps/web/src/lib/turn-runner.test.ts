import { describe, expect, it } from "vitest";
import { ApiError } from "./errors";
import type { Frame, StreamEvent } from "./stream";
import { type Outcome, type RunnerDeps, TurnRunner } from "./turn-runner";
import type { TurnInfo } from "./turns";

const f = (seq: number | null, event: StreamEvent): Frame => ({ seq, event });
const turn = (state: "queued" | "running" | "done" | "stopped", position?: number) =>
  ({ type: "turn", id: "t1", state, ...(position ? { position } : {}) }) as StreamEvent;
const text = (delta: string) => ({ type: "text", delta }) as StreamEvent;

/** A stream that yields these frames, then ends (or throws, like a dropped connection). */
async function* stream(frames: Frame[], fail?: Error) {
  for (const x of frames) yield x;
  if (fail) throw fail;
}

function harness(deps: Partial<RunnerDeps>) {
  const frames: [string, Frame][] = [];
  const ended: [string, Outcome][] = [];
  const modes: string[] = [];
  const runner = new TurnRunner(
    {
      post: () => stream([]),
      events: () => stream([]),
      list: async () => [],
      stop: async () => "stopped",
      sleep: async () => {},
      backoff: () => 0,
      ...deps,
    },
    {
      frame: (k, x) => frames.push([k, x]),
      ended: (k, o) => ended.push([k, o]),
      reconnecting: () => {},
      mode: (m) => modes.push(m),
    },
  );
  const texts = () =>
    frames.map(([, x]) => (x.event.type === "text" ? x.event.delta : null)).filter(Boolean);
  return { runner, frames, ended, modes, texts };
}

describe("TurnRunner", () => {
  it("resumes a dropped POST from the last seq, and never applies a frame twice", async () => {
    const afters: number[] = [];
    const h = harness({
      post: () => stream([f(1, turn("running")), f(2, text("Hel"))], new TypeError("network")),
      events: (_id, after) => {
        afters.push(after);
        // The log replays from `after`; a server that sends one we have is ignored anyway.
        return stream([f(2, text("Hel")), f(3, text("lo")), f(4, turn("done"))]);
      },
    });
    await h.runner.send("k", { text: "hi", clientId: "k" });
    expect(afters).toEqual([2]);
    expect(h.texts()).toEqual(["Hel", "lo"]);
    expect(h.ended).toEqual([["k", { how: "done" }]]);
    expect(h.modes).toEqual(["turns"]);
  });

  it("reconnects with backoff when the events stream keeps failing, then carries on", async () => {
    let calls = 0;
    const waits: number[] = [];
    const h = harness({
      events: (_id, after) => {
        calls++;
        if (calls < 3) return stream([], new TypeError("offline"));
        return stream([f(after + 1, text("ok")), f(after + 2, turn("done"))]);
      },
      sleep: async (ms) => {
        waits.push(ms);
      },
      backoff: (n) => 100 * (n + 1),
    });
    h.runner.attach("k", "t1", 7);
    await new Promise((r) => setTimeout(r, 0));
    expect(waits).toEqual([100, 200]);
    expect(h.frames.map(([, x]) => x.seq)).toEqual([8, 9]);
    expect(h.ended).toEqual([["k", { how: "done" }]]);
  });

  it("settles a turn whose log is gone (it ended a while ago)", async () => {
    const h = harness({ events: () => stream([], new ApiError(404, "gone")) });
    h.runner.attach("k", "t1");
    await new Promise((r) => setTimeout(r, 0));
    expect(h.ended).toEqual([["k", { how: "settled", state: "done" }]]);
  });

  it("settles a stream that closed early when the list says the turn is over", async () => {
    const list = async (): Promise<TurnInfo[]> => [
      { id: "t1", messageId: "m", state: "stopped", lastSeq: 3 },
    ];
    const h = harness({ events: () => stream([f(1, text("a"))]), list });
    h.runner.attach("k", "t1");
    await new Promise((r) => setTimeout(r, 0));
    expect(h.ended).toEqual([["k", { how: "settled", state: "stopped" }]]);
  });

  it("cancels a queued message once the server says which turn it is", async () => {
    const stopped: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const h = harness({
      post: async function* () {
        await gate;
        yield f(1, turn("queued", 1));
        yield f(2, turn("stopped"));
      },
      stop: async (id) => {
        stopped.push(id);
        return "stopped";
      },
    });
    const sending = h.runner.send("k", { text: "later", clientId: "k" });
    expect(h.runner.stop("k")).toBe(true); // no turn id yet: remembered
    expect(stopped).toEqual([]);
    release();
    await sending;
    expect(stopped).toEqual(["t1"]);
    expect(h.ended).toEqual([["k", { how: "done" }]]);
  });

  it("works as before with an old server: no turn event, a dropped stream is lost", async () => {
    const h = harness({ post: () => stream([f(null, text("par"))], new TypeError("network")) });
    await h.runner.send("k", { text: "hi", clientId: "k" });
    expect(h.modes).toEqual(["legacy"]);
    expect(h.ended).toEqual([["k", { how: "lost" }]]);
  });

  it("reports a message that was never sent", async () => {
    const h = harness({
      post: () => stream([], new ApiError(401, "You've been signed out.")),
    });
    await h.runner.send("k", { text: "hi", clientId: "k" });
    expect(h.ended[0][1]).toMatchObject({ how: "failed", error: { status: 401 } });
  });

  it("reconnects at once from where it was when the tab comes back (kickAll)", async () => {
    const afters: number[] = [];
    const waits: number[] = [];
    const h = harness({
      events: (_id, after, signal) => {
        afters.push(after);
        if (afters.length === 1)
          // A stream that went quiet while the phone was locked: it only ends when aborted.
          return (async function* () {
            yield f(after + 1, text("a"));
            await new Promise((_, reject) =>
              signal.addEventListener("abort", () => reject(new DOMException("aborted"))),
            );
          })();
        return stream([f(after + 1, text("b")), f(after + 2, turn("done"))]);
      },
      sleep: async (ms) => {
        waits.push(ms);
      },
      backoff: () => 999,
    });
    h.runner.attach("k", "t1", 4);
    await new Promise((r) => setTimeout(r, 0));
    h.runner.kickAll();
    await new Promise((r) => setTimeout(r, 0));
    expect(afters).toEqual([4, 5]);
    expect(waits).toEqual([]); // no backoff for a kick
    expect(h.texts()).toEqual(["a", "b"]);
    expect(h.ended).toEqual([["k", { how: "done" }]]);
  });
});
