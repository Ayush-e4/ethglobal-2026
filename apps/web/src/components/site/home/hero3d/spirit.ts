import { Color, Group, Mesh, type ShaderMaterial, Vector3 } from "three";
import { MASCOT_TONES } from "../../../bazaar/Mascot";
import type { StallTone } from "./bus";
import { type Pt, panel } from "./fold";
import { type Light, paperMaterial } from "./paper";

/**
 * A paper spirit in three dimensions: the mascot's own outline (the same points as the SVG),
 * cut into four panels. The two body halves meet at a centre crease, folded towards you like a
 * card standing up; each arm is a flap hinged at the body. The face is drawn on the paper.
 */

/** Drawing units (the mascot's 64-unit grid) to scene units: a spirit stands about 0.85 tall. */
const S = 1 / 60;
const toScene = ([x, y]: Pt): Pt => [(x - 28) * S, (57 - y) * S];
const uvOf = (p: Pt): Pt => [p[0] / S / 64 + 28 / 64, 1 - (57 - p[1] / S) / 64];

const RIGHT_HALF: Pt[] = [
  [28, 6],
  [43, 16],
  [44.5, 30],
  [45, 40.5],
  [46, 57],
  [28, 51.5],
];
const RIGHT_ARM: Pt[] = [
  [44.5, 30],
  [53, 37],
  [45, 40.5],
];
const mirror = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [56 - x, y] as Pt).reverse();

/** Where the spirit's centre is (its turning point), in scene units above its feet. */
export const SPIRIT_MID = 0.42;

export interface Spirit {
  tone: StallTone;
  root: Group;
  turn: Group;
  halves: [Group, Group];
  arms: [{ pivot: Group; axis: Vector3 }, { pivot: Group; axis: Vector3 }];
  material: ShaderMaterial;
}

function arm(points: Pt[], hingeFrom: Pt, hingeTo: Pt, material: ShaderMaterial) {
  const a = toScene(hingeFrom);
  const b = toScene(hingeTo);
  const pts = points.map(toScene);
  const geo = panel({ points: pts, origin: a, uv: uvOf, creases: [[a, b]] });
  const pivot = new Group();
  pivot.position.set(a[0], a[1], 0);
  pivot.add(new Mesh(geo, material));
  const axis = new Vector3(b[0] - a[0], b[1] - a[1], 0).normalize();
  return { pivot, axis };
}

export function makeSpirit(light: Light, tone: StallTone): Spirit {
  const t = MASCOT_TONES[tone];
  const back = new Color(t.body).lerp(new Color("#ffffff"), 0.6).getStyle();
  const material = paperMaterial(light, {
    color: t.body,
    fold: t.fold,
    back,
    face: true,
    crease: true,
    grainScale: 1.4,
  });

  const right = new Group();
  const left = new Group();
  const armHinge = [toScene([44.5, 30]), toScene([45, 40.5])] as const;
  const mirrorHinge = [toScene([11.5, 30]), toScene([11, 40.5])] as const;
  right.add(
    new Mesh(panel({ points: RIGHT_HALF.map(toScene), uv: uvOf, creases: [armHinge] }), material),
  );
  left.add(
    new Mesh(
      panel({ points: mirror(RIGHT_HALF).map(toScene), uv: uvOf, creases: [mirrorHinge] }),
      material,
    ),
  );
  // Each arm turns about its hinge; the left one's hinge runs upwards so "positive" folds forward too.
  const rArm = arm(RIGHT_ARM, [44.5, 30], [45, 40.5], material);
  const lArm = arm(mirror(RIGHT_ARM), [11, 40.5], [11.5, 30], material);
  right.add(rArm.pivot);
  left.add(lArm.pivot);

  const body = new Group();
  body.position.y = -SPIRIT_MID;
  body.add(left, right);
  const turn = new Group();
  turn.position.y = SPIRIT_MID;
  turn.add(body);
  const root = new Group();
  root.add(turn);
  return { tone, root, turn, halves: [left, right], arms: [lArm, rArm], material };
}

/**
 * Set the folds: `crease` is how far each half turns back from flat (radians), and each arm's
 * angle about its hinge (positive folds forward, towards you).
 */
export function foldSpirit(s: Spirit, crease: number, armL: number, armR: number) {
  s.halves[0].rotation.y = -crease;
  s.halves[1].rotation.y = crease;
  s.arms[0].pivot.quaternion.setFromAxisAngle(s.arms[0].axis, armL);
  s.arms[1].pivot.quaternion.setFromAxisAngle(s.arms[1].axis, armR);
}
