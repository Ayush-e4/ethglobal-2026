import type { LiveEvent } from "@app/shared";
import { describe, expect, it } from "vitest";
import { ago, applyLive, countdown, initials, nest, parseLive, proofCount } from "./live";

const ev = (id: string, at: string, over: Partial<LiveEvent> = {}): LiveEvent => ({
  id,
  at,
  kind: "tool",
  state: "done",
  actor: { kind: "assistant", name: "Assistant" },
  label: id,
  proofs: [],
  ...over,
});

describe("applyLive", () => {
  const a = ev("a", "2026-12-05T10:00:00Z");
  const b = ev("b", "2026-12-05T10:01:00Z");
  it("a snapshot replaces everything", () => {
    expect(applyLive([a], { type: "snapshot", events: [b] })).toEqual([b]);
  });
  it("a new event goes where its time says", () => {
    const mid = ev("m", "2026-12-05T10:00:30Z");
    expect(applyLive([a, b], { type: "event", event: mid }).map((e) => e.id)).toEqual([
      "a",
      "m",
      "b",
    ]);
  });
  it("a changed event keeps its seat; one that moved goes to its new time", () => {
    const done = { ...a, state: "now" as const };
    expect(applyLive([a, b], { type: "event", event: done })[0]?.state).toBe("now");
    const moved = ev("a", "2026-12-05T10:05:00Z");
    expect(applyLive([a, b], { type: "event", event: moved }).map((e) => e.id)).toEqual(["b", "a"]);
  });
});

describe("nest", () => {
  it("hangs a sub-hire under its hire, and a parentless one stays top-level", () => {
    const hire = ev("hire:1", "2026-12-05T10:00:00Z");
    const sub = ev("subhire:1", "2026-12-05T10:00:10Z", { parent: "hire:1" });
    const orphan = ev("subhire:2", "2026-12-05T10:00:20Z", { parent: "hire:gone" });
    const { top, kids } = nest([hire, sub, orphan]);
    expect(top.map((e) => e.id)).toEqual(["hire:1", "subhire:2"]);
    expect(kids.get("hire:1")?.map((e) => e.id)).toEqual(["subhire:1"]);
  });
});

describe("small helpers", () => {
  it("reads only our messages", () => {
    expect(parseLive("{}")).toBeNull();
    expect(parseLive("nope")).toBeNull();
    expect(parseLive('{"type":"snapshot","events":[]}')).toEqual({ type: "snapshot", events: [] });
  });
  it("counts proofs, not the mirror node's copies", () => {
    const p = [
      { kind: "tx" as const, label: "t", url: "u" },
      { kind: "mirror" as const, label: "m", url: "u" },
    ];
    expect(proofCount([ev("x", "2026-12-05T10:00:00Z", { proofs: p })])).toBe(1);
  });
  it("says time plainly", () => {
    const now = Date.parse("2026-12-05T10:10:00Z");
    expect(ago("2026-12-05T10:09:58Z", now)).toBe("just now");
    expect(ago("2026-12-05T10:07:00Z", now)).toBe("3 min ago");
    expect(countdown(83)).toBe("1:23");
    expect(initials("StayWise")).toBe("SW");
    expect(initials("Bank Check")).toBe("BC");
  });
});
