import { describe, expect, it } from "vitest";
import { frameBatcher, revealCut, revealStep } from "./smooth";

describe("frameBatcher", () => {
  const manual = () => {
    let pending: (() => void) | null = null;
    const schedule = (run: () => void) => {
      pending = run;
      return () => {
        pending = null;
      };
    };
    return { schedule, frame: () => pending?.() };
  };

  it("delivers everything pushed in one frame together, in order", () => {
    const { schedule, frame } = manual();
    const got: number[][] = [];
    const b = frameBatcher<number>((xs) => got.push(xs), schedule);
    b.push(1);
    b.push(2);
    b.push(3);
    expect(got).toEqual([]);
    frame();
    b.push(4);
    frame();
    expect(got).toEqual([[1, 2, 3], [4]]);
  });

  it("flushes now when asked, and nothing is delivered twice", () => {
    const { schedule, frame } = manual();
    const got: string[][] = [];
    const b = frameBatcher<string>((xs) => got.push(xs), schedule);
    b.push("a");
    b.flush();
    frame();
    b.flush();
    expect(got).toEqual([["a"]]);
  });

  it("drops what's buffered once disposed", () => {
    const { schedule, frame } = manual();
    const got: number[][] = [];
    const b = frameBatcher<number>((xs) => got.push(xs), schedule);
    b.push(1);
    b.dispose();
    frame();
    expect(got).toEqual([]);
  });
});

describe("revealStep", () => {
  it("never passes what has arrived, and stops when caught up", () => {
    expect(revealStep(10, 12, 16)).toBe(12);
    expect(revealStep(12, 12, 16)).toBe(12);
  });

  it("glides a big chunk in over a few frames instead of all at once", () => {
    let shown = 0;
    const frames: number[] = [];
    while (shown < 600) {
      shown = revealStep(shown, 600, 16);
      frames.push(shown);
    }
    expect(frames[0]).toBeLessThan(100);
    expect(frames.length).toBeGreaterThan(5);
    expect(frames.length).toBeLessThan(80); // caught up in about a second at most
  });

  it("keeps a steady floor so a slow stream still moves", () => {
    expect(revealStep(0, 3, 16)).toBeGreaterThanOrEqual(1);
  });
});

describe("revealCut", () => {
  it("backs up to the last space instead of ending mid-word", () => {
    expect(revealCut("Hello wonderful world", 9)).toBe("Hello ");
    expect(revealCut("Hello", 9)).toBe("Hello");
  });
});
