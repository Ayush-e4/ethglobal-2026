import { describe, expect, it } from "vitest";
import {
  applyRunEvent,
  emptyRun,
  fromRunView,
  isFinished,
  parseRunEvent,
  resultText,
} from "./runs";

describe("applyRunEvent", () => {
  it("collects steps, follows status, and ends with the message", () => {
    let s = emptyRun();
    s = applyRunEvent(s, { seq: 1, type: "status", payload: { status: "running" } });
    s = applyRunEvent(s, { seq: 2, type: "step", payload: { label: "Reading the page" } });
    s = applyRunEvent(s, { seq: 3, type: "message", payload: { text: "Done: it costs 12." } });
    s = applyRunEvent(s, { seq: 4, type: "status", payload: { status: "succeeded" } });
    expect(s).toEqual({
      status: "succeeded",
      steps: [{ seq: 2, label: "Reading the page" }],
      result: "Done: it costs 12.",
      error: null,
    });
    expect(isFinished(s.status)).toBe(true);
  });

  it("ignores a replayed step after a reconnect", () => {
    const once = applyRunEvent(emptyRun("running"), {
      seq: 2,
      type: "step",
      payload: { text: "A" },
    });
    expect(applyRunEvent(once, { seq: 2, type: "step", payload: { text: "A" } })).toBe(once);
  });

  it("fails on an error event", () => {
    const s = applyRunEvent(emptyRun("running"), {
      seq: 1,
      type: "error",
      payload: { message: "No luck" },
    });
    expect(s).toMatchObject({ status: "failed", error: "No luck" });
  });
});

describe("run helpers", () => {
  it("reads a result from text or an object", () => {
    expect(resultText("hi")).toBe("hi");
    expect(resultText({ summary: "ok" })).toBe("ok");
    expect(resultText({ n: 1 })).toBeNull();
  });
  it("starts a card from a saved run", () => {
    const v = {
      id: "r",
      title: "t",
      status: "succeeded" as const,
      output: { text: "x" },
      error: null,
      stepCount: 3,
    };
    expect(fromRunView(v).result).toBe("x");
  });
  it("parses an event line", () => {
    expect(parseRunEvent('{"seq":1,"type":"step","payload":{"label":"A"}}')?.seq).toBe(1);
    expect(parseRunEvent("nope")).toBeNull();
  });
});
