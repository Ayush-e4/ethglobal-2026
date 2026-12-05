import { describe, expect, it } from "vitest";
import {
  altOf,
  captionText,
  LIVE_START,
  liveHeard,
  liveLoaded,
  liveTick,
  shotsOf,
  stepLabel,
  toShot,
} from "./shots";

const C = "11111111-2222-4333-8444-555555555555";
const H = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const url = (n: number) => `/api/chats/${C}/hires/${H}/shots/${n}`;
const item = (n: number, caption = `Step ${n}`) => ({
  n,
  url: url(n),
  caption,
  at: "2026-12-06T08:30:00.000Z",
});

describe("the screenshots card", () => {
  it("draws only this app's own proxy, in step order, at most four, each once", () => {
    const got = shotsOf([
      item(9),
      { ...item(3), url: "https://agent.example/jobs/x/steps/3/shot" }, // the agent's own address
      { ...item(4), url: "/api/code-files/a/b" },
      item(2),
      item(2),
      item(5),
      item(7),
      item(8),
      null,
      { ...item(6), n: 0 },
    ]);
    expect(got.map((s) => s.n)).toEqual([2, 5, 7, 8]);
  });

  it("keeps a caption to one short line, and says what each screen was for a screen reader", () => {
    expect(captionText('Click\n  "Next"')).toBe('Click "Next"');
    expect(captionText("x".repeat(100))).toHaveLength(80);
    expect(captionText(undefined)).toBe("");
    expect(toShot({ ...item(4), caption: 42 })?.caption).toBe("");
    expect(altOf(item(4, 'Click "Mystery"'), "Browse")).toBe('Browse\'s screen: Click "Mystery"');
    expect(altOf(item(4, ""), "Browse")).toBe("Browse's screen at step 4");
  });

  it("labels a step with its time, or just its number", () => {
    expect(stepLabel(item(4), "UTC")).toBe("Step 4 · 08:30");
    expect(stepLabel({ n: 4, at: "" })).toBe("Step 4");
    expect(stepLabel({ n: 4, at: "not a date" })).toBe("Step 4");
  });
});

describe("the live thumbnail", () => {
  it("asks for the newest step, then loads its picture: one request a tick", () => {
    let s = LIVE_START;
    expect(liveTick(s)).toBe("poll");
    s = liveHeard(s, { latest: item(3), done: false });
    expect(liveTick(s)).toBe("load");
    s = liveLoaded(s, true);
    expect(s.shown?.n).toBe(3);
    expect(liveTick(s)).toBe("poll");
    // The same step again, or an older one: nothing to load.
    s = liveHeard(s, { latest: item(3), done: false });
    expect(liveTick(s)).toBe("poll");
    s = liveHeard(s, { latest: item(2), done: false });
    expect(s.next).toBeNull();
  });

  it("loads the last picture after the job is done, then stops", () => {
    let s = liveHeard(LIVE_START, { latest: item(9), done: true });
    expect(liveTick(s)).toBe("load");
    s = liveLoaded(s, true);
    expect(liveTick(s)).toBe("stop");
  });

  it("stops for a job that isn't a browsing one, rides out a blip, skips a picture that's gone", () => {
    expect(liveTick(liveHeard(LIVE_START, "missing"))).toBe("stop");
    expect(liveHeard(LIVE_START, null)).toEqual(LIVE_START);
    expect(liveHeard(LIVE_START, { latest: { ...item(3), url: "https://x/y" } }).next).toBeNull();
    const s = liveLoaded(liveHeard(LIVE_START, { latest: item(3), done: false }), false);
    expect(s).toMatchObject({ shown: null, next: null });
    expect(liveTick(s)).toBe("poll");
  });
});
