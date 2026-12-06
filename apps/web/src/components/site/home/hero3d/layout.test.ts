import { describe, expect, it } from "vitest";
import { canvasRect, fitStage, stageSquare } from "./layout";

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

describe("stage square", () => {
  it("holds a wide spot to its width over the spirits' spread, centred", () => {
    const q = stageSquare({ left: 700, top: 0, width: 684, height: 720 }, true);
    expect(q.width).toBeCloseTo(600, 5);
    expect(q.height).toBe(q.width);
    expect(q.left + q.width / 2).toBeCloseTo(700 + 342, 5);
    expect(q.top + q.height / 2).toBeCloseTo(360, 5);
  });

  it("takes the shorter side on a phone", () => {
    const q = stageSquare({ left: 0, top: 500, width: 390, height: 300 }, false);
    expect(q.width).toBe(300);
    expect(q.left).toBe(45);
  });
});
