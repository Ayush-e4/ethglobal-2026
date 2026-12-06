import { describe, expect, it } from "vitest";
import { hireGlance } from "./hire-steps";

const glance = (status: Parameters<typeof hireGlance>[0]["status"], canUndo = false) =>
  hireGlance({ status, hire: null, name: "Quill", canUndo, gone: false });

describe("a hire at a glance", () => {
  it("walks three steps: paid into safekeeping, working, done", () => {
    expect(glance("paying")).toEqual({ kind: "steps", states: ["now", "todo", "todo"] });
    expect(glance("held", true)).toEqual({ kind: "steps", states: ["done", "todo", "todo"] });
    expect(glance("held")).toEqual({ kind: "steps", states: ["done", "now", "todo"] });
    expect(glance("delivered")).toEqual({ kind: "steps", states: ["done", "done", "done"] });
    expect(glance("released")).toEqual({ kind: "steps", states: ["done", "done", "done"] });
  });

  it("says in one line how it ended otherwise", () => {
    expect(glance("cancelled")).toMatchObject({
      kind: "note",
      text: "Undone. Your money is back.",
    });
    expect(glance("refunded")).toMatchObject({ text: "Quill refunded you in full." });
    expect(glance("disputed")).toMatchObject({ tone: "bad" });
    expect(glance("failed")).toMatchObject({ text: "It didn't go through.", tone: "bad" });
    expect(
      hireGlance({ status: "held", hire: null, name: "Q", canUndo: false, gone: true }).kind,
    ).toBe("note");
  });
});
