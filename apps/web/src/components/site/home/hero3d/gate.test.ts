import { describe, expect, it } from "vitest";
import { heroOverride, keepsUp } from "./gate";

describe("hero gate", () => {
  it("reads the override from the address", () => {
    expect(heroOverride("?hero=gl")).toBe("gl");
    expect(heroOverride("?hero=video&x=1")).toBe("video");
    expect(heroOverride("?hero=nope")).toBeNull();
    expect(heroOverride("")).toBeNull();
  });

  it("keeps the scene on a machine that keeps up", () => {
    const smooth = [80, 60, 40, 20, 20, 20, 20, 20, ...Array(40).fill(16.7)];
    expect(keepsUp(smooth)).toBe(true);
  });

  it("gives up on a machine that can't", () => {
    const slow = [80, 60, ...Array(40).fill(45)];
    expect(keepsUp(slow)).toBe(false);
  });

  it("doesn't judge on too few frames", () => {
    expect(keepsUp([100, 100, 100])).toBe(true);
  });
});
