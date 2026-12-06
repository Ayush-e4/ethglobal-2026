import {
  CanvasTexture,
  CircleGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  SRGBColorSpace,
  type Texture,
  Vector2,
} from "three";
import { type Pt, panel, roundedRect } from "./fold";
import { type Light, paperMaterial } from "./paper";

/**
 * The scene's other paper: a slip that unfolds (a bid's price tag, or the job itself), the coin,
 * the envelope that holds it (the escrow), the ring that marks who was picked, and soft shadows.
 */

export interface Slip {
  group: Group;
  hinge: Group;
}

/** A slip folded in half across the middle; `openSlip` unfolds it. The words run across both halves. */
export function makeSlip(light: Light, w: number, h: number, map: Texture): Slip {
  const material = paperMaterial(light, { color: "#ffffff", map, crease: true, grainScale: 1.2 });
  const uv = (p: Pt): Pt => [(p[0] + w / 2) / w, (p[1] + h / 2) / h];
  const crease = [[[-w / 2, 0] as Pt, [w / 2, 0] as Pt] as const];
  const r = Math.min(w, h) * 0.12;
  const half = (top: boolean) =>
    roundedRect(w, h / 2, r, top, !top).map(([x, y]) => [x, y + (top ? h / 4 : -h / 4)] as Pt);
  const group = new Group();
  group.add(new Mesh(panel({ points: half(true), uv, creases: crease }), material));
  const hinge = new Group();
  const bottom = new Mesh(panel({ points: half(false), uv, creases: crease }), material);
  bottom.position.z = -0.002;
  hinge.add(bottom);
  group.add(hinge);
  return { group, hinge };
}

/** 0: folded shut (the lower half tucked behind); 1: open, with the faint bend paper keeps. */
export function openSlip(s: Slip, open: number) {
  s.hinge.rotation.x = (1 - open) * Math.PI * 0.97 + 0.08 * open;
}

/** A coin: a thin disc with a raised rim, standing to face you. */
export function makeCoin(light: Light) {
  const r = 0.17;
  const t = 0.016;
  const profile = [
    [0, t * 0.6],
    [r * 0.76, t * 0.6],
    [r * 0.8, t],
    [r, t],
    [r, -t],
    [r * 0.8, -t],
    [r * 0.76, -t * 0.6],
    [0, -t * 0.6],
  ].map(([x, y]) => new Vector2(x, y));
  const material = paperMaterial(light, { color: "#f6c453", back: "#f6c453", spec: 0.28 });
  const mesh = new Mesh(new LatheGeometry(profile, 44), material);
  mesh.rotation.x = Math.PI / 2;
  const group = new Group();
  group.add(mesh);
  return group;
}

export interface Envelope {
  group: Group;
  flap: Group;
  seal: Mesh;
}

/** The escrow: a butter-yellow envelope with a flap that folds shut and a violet seal. */
export function makeEnvelope(light: Light): Envelope {
  const w = 0.8;
  const h = 0.52;
  const uv = (p: Pt): Pt => [(p[0] + w / 2) / w, (p[1] + h / 2) / h];
  const group = new Group();
  const inside = paperMaterial(light, { color: "#f1d68c", back: "#fff0c2", grainScale: 1.5 });
  group.add(new Mesh(panel({ points: roundedRect(w, h, 0.03), uv }), inside));

  const pocketPts: Pt[] = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h * 0.2],
    [0, -h * 0.08],
    [-w / 2, h * 0.2],
  ];
  const front = paperMaterial(light, { color: "#fff0c2", back: "#f1d68c", crease: true });
  const pocket = new Mesh(
    panel({
      points: pocketPts,
      uv,
      creases: [
        [
          [-w / 2, -h / 2],
          [w / 2, -h / 2],
        ],
      ],
    }),
    front,
  );
  pocket.position.z = 0.04;
  group.add(pocket);

  const flapPts: Pt[] = [
    [-w / 2, 0],
    [w / 2, 0],
    [0, -h * 0.64],
  ];
  const flapMat = paperMaterial(light, { color: "#ffe9a8", back: "#f6dc92", crease: true });
  const flap = new Group();
  flap.position.set(0, h / 2, 0.046);
  flap.add(
    new Mesh(
      panel({
        points: flapPts,
        uv,
        creases: [
          [
            [-w / 2, 0],
            [w / 2, 0],
          ],
        ],
      }),
      flapMat,
    ),
  );
  const sealMat = paperMaterial(light, { color: "#5b34e6", back: "#5b34e6", spec: 0.12 });
  const seal = new Mesh(new CircleGeometry(0.058, 40), sealMat);
  seal.position.set(0, -h * 0.64 + 0.085, 0.006);
  flap.add(seal);
  group.add(flap);
  return { group, flap, seal };
}

/** 0: flap standing open, leaning back; 1: folded down over the front. */
export function closeFlap(e: Envelope, shut: number) {
  e.flap.rotation.x = (1 - shut) * Math.PI * 0.86;
}

function radial(stops: [number, string][]) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d");
  if (g) {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [at, col] of stops) grad.addColorStop(at, col);
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(c);
}

/** One soft round shadow texture, shared by every shadow on the floor. */
export function shadowTexture() {
  return radial([
    [0, "rgba(255,255,255,1)"],
    [0.45, "rgba(255,255,255,0.55)"],
    [1, "rgba(255,255,255,0)"],
  ]);
}

/** A soft contact shadow lying on the floor (y = 0), sized and darkened by the scene. */
export function makeShadow(tex: Texture, size: number) {
  const m = new MeshBasicMaterial({
    map: tex,
    color: "#2a2050",
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  const mesh = new Mesh(new PlaneGeometry(size, size * 0.62), m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -1;
  return mesh;
}

/** The violet ring under the spirit that's picked. */
export function makeRing() {
  const m = new MeshBasicMaterial({ color: "#5b34e6", transparent: true, opacity: 0 });
  const mesh = new Mesh(new RingGeometry(0.36, 0.385, 72), m);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/** A pale lavender pool of light on the floor under the stage. */
export function makeFloor() {
  const tex = radial([
    [0, "rgba(236,231,255,0.8)"],
    [0.5, "rgba(236,231,255,0.35)"],
    [1, "rgba(236,231,255,0)"],
  ]);
  tex.colorSpace = SRGBColorSpace;
  const m = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const mesh = new Mesh(new PlaneGeometry(6, 3.4), m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -2;
  return mesh;
}
