import { describe, expect, it } from "vitest";
import { backoff, isOpen, newClientId, toTurnInfo } from "./turns";

describe("turns", () => {
  it("reads a turn from the list, and skips a bad one", () => {
    expect(
      toTurnInfo({ id: "t1", messageId: "m1", state: "queued", position: 2, lastSeq: 4 }),
    ).toEqual({ id: "t1", messageId: "m1", state: "queued", position: 2, lastSeq: 4 });
    expect(toTurnInfo({ id: "t1", state: "dancing" })).toBeNull();
    expect(toTurnInfo(null)).toBeNull();
    expect(toTurnInfo({ id: "t2", state: "running" })).toMatchObject({ lastSeq: 0, messageId: "" });
  });

  it("knows which states are still going", () => {
    expect(
      ["queued", "running", "done", "stopped", "error"].map((s) => isOpen(s as never)),
    ).toEqual([true, true, false, false, false]);
  });

  it("backs off 0.5 s, 1 s, 2 s … to 15 s at most", () => {
    const mid = () => 0.5;
    expect([0, 1, 2, 3, 10].map((n) => backoff(n, mid))).toEqual([500, 1000, 2000, 4000, 15000]);
  });
});

describe("newClientId", () => {
  it("is a v4 uuid", () => {
    expect(newClientId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
