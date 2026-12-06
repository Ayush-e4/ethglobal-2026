/**
 * Fitting the stage to the page. The canvas can be larger than the spot the stage belongs in (on
 * wide screens it covers the whole hero, so paper can fly in from the box); the camera is aimed
 * off-centre so the stage sits square in its spot, with no skew from the wider view.
 */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Fit {
  /** Vertical field of view, degrees, for the full (virtual) view. */
  fov: number;
  /** The full view and where the canvas sits in it (for camera.setViewOffset). */
  fullWidth: number;
  fullHeight: number;
  offsetX: number;
  offsetY: number;
}

/**
 * The camera fit for a canvas, the spot inside it (both in px, the spot relative to the canvas),
 * how much of the scene the spot should show (scene units, top to bottom) and the camera distance.
 */
export function fitStage(canvas: Rect, spot: Rect, sceneHeight: number, distance: number): Fit {
  const cx = spot.left + spot.width / 2;
  const cy = spot.top + spot.height / 2;
  const size = Math.max(1, Math.min(spot.width, spot.height));
  const fullWidth = 2 * Math.max(cx, canvas.width - cx, 1);
  const fullHeight = 2 * Math.max(cy, canvas.height - cy, 1);
  const unitsTall = (fullHeight / size) * sceneHeight;
  const fov = (2 * Math.atan(unitsTall / 2 / distance) * 180) / Math.PI;
  return { fov, fullWidth, fullHeight, offsetX: fullWidth / 2 - cx, offsetY: fullHeight / 2 - cy };
}

/** Where the canvas goes inside the hero: all of it on wide screens, a band around the spot on narrow. */
export function canvasRect(section: Rect, spot: Rect, wide: boolean): Rect {
  if (wide) return { left: 0, top: 0, width: section.width, height: section.height };
  const pad = spot.height * 0.06;
  return { left: 0, top: spot.top - pad, width: section.width, height: spot.height + pad * 2 };
}

/**
 * The square the stage is fitted to, centred in its spot. The four spirits stand wider than the
 * stage is tall (about 1.14 times, with the lean towards the pointer), so on wide screens the
 * square is held to the spot's width over that; on phones the scene is framed looser already, and
 * sits just below centre in its spot, the caption snug above it and the chain clear of the fold.
 */
export function stageSquare(spot: Rect, wide: boolean): Rect {
  const side = Math.max(1, Math.min(spot.width / (wide ? 1.14 : 1), spot.height));
  return {
    left: spot.left + (spot.width - side) / 2,
    top: spot.top + (spot.height - side) / 2 + (wide ? 0 : side * 0.02),
    width: side,
    height: side,
  };
}
