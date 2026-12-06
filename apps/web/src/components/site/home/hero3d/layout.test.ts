import { describe, expect, it } from "vitest";
import { canvasRect, fitStage } from "./layout";

describe("stage fit", () => {
  it("centres a full-canvas spot with no offset", () => {
    const f = fitStage(
      { left: 0, top: 0, width: 400, height: 400 },
      { left: 0, top: 0, width: 400, height: 400 },
      4,
      8,
    );
    expect(f.offsetX).toBe(0);
    expect(f.offsetY).toBe(0);
    expect(f.fullWidth).toBe(400);
    expect(f.fov).toBeCloseTo((2 * Math.atan(0.25) * 180) / Math.PI, 5);
  });

  it("aims off-centre at a spot on the right of a wide canvas", () => {
    const f = fitStage(
      { left: 0, top: 0, width: 1440, height: 800 },
      { left: 800, top: 130, width: 540, height: 540 },
      4,
      8,
    );
    // Spot centre at x 1070: the full view is twice its distance to the far (left) edge.
    expect(f.fullWidth).toBe(2140);
    expect(f.offsetX).toBe(0);
    expect(f.fullHeight).toBe(800);
    expect(f.offsetY).toBe(0);
  });

  it("puts the canvas around the spot on narrow screens", () => {
    const r = canvasRect(
      { left: 0, top: 0, width: 390, height: 1400 },
      { left: 16, top: 800, width: 358, height: 358 },
      false,
    );
    expect(r.width).toBe(390);
    expect(r.top).toBeLessThan(800);
    expect(r.top + r.height).toBeGreaterThan(1158);
  });
});
