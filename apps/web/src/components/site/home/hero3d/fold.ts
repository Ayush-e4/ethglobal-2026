import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from "three";

/**
 * Folding, the real way: a paper thing is a few flat panels, each a polygon hinged to the next
 * along a crease line. Turning a panel about its hinge is exactly how paper folds (panels stay
 * flat, creases do the bending), and the light changes across the panels on its own.
 */

export type Pt = readonly [number, number];
export type Line = readonly [Pt, Pt];

/** Distance from p to the infinite line through a and b. */
function lineDistance(p: Pt, [a, b]: Line) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
}

export interface PanelSpec {
  /** The outline, in the thing's own flat (unfolded) plane. */
  points: Pt[];
  /** Where the panel's hinge sits: the outline is stored relative to it. */
  origin?: Pt;
  /** Texture coordinates for a point of the flat sheet. */
  uv: (p: Pt) => Pt;
  /** Crease lines along this panel's edges, for the shadow that gathers in a fold. */
  creases?: Line[];
}

/** A flat panel as geometry: triangulated, facing +z, with uv and distance-to-crease per point. */
export function panel({ points, origin = [0, 0], uv, creases = [] }: PanelSpec): BufferGeometry {
  const contour = points.map(([x, y]) => new Vector2(x, y));
  const tris = ShapeUtils.triangulateShape(contour, []);
  const pos: number[] = [];
  const uvs: number[] = [];
  const nor: number[] = [];
  const crease: number[] = [];
  for (const tri of tris) {
    const [a, b, c] = tri.map((i) => points[i] as Pt) as [Pt, Pt, Pt];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    const ordered = area >= 0 ? [a, b, c] : [a, c, b];
    for (const p of ordered) {
      pos.push(p[0] - origin[0], p[1] - origin[1], 0);
      nor.push(0, 0, 1);
      const t = uv(p);
      uvs.push(t[0], t[1]);
      crease.push(creases.length ? Math.min(...creases.map((l) => lineDistance(p, l))) : 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  g.setAttribute("crease", new Float32BufferAttribute(crease, 1));
  return g;
}

/** A rounded rectangle's outline, centred on 0, corners rounded on the chosen sides. */
export function roundedRect(w: number, h: number, r: number, top = true, bottom = true): Pt[] {
  const pts: Pt[] = [];
  const corner = (cx: number, cy: number, from: number, round: boolean, x: number, y: number) => {
    if (!round) {
      pts.push([x, y]);
      return;
    }
    for (let i = 0; i <= 5; i++) {
      const a = from + (i / 5) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  const hw = w / 2;
  const hh = h / 2;
  corner(hw - r, -hh + r, -Math.PI / 2, bottom, hw, -hh);
  corner(hw - r, hh - r, 0, top, hw, hh);
  corner(-hw + r, hh - r, Math.PI / 2, top, -hw, hh);
  corner(-hw + r, -hh + r, Math.PI, bottom, -hw, -hh);
  return pts;
}
