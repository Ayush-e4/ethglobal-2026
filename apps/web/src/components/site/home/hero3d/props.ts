import {
  CanvasTexture,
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
 * The scene's other paper: a slip that unfolds (a bid's price tag, or the request itself), the
 * coin, the ring that marks who was picked, and soft shadows.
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
