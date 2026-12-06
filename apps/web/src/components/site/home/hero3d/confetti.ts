import {
  Color,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from "three";
import { type Light, paperMaterial } from "./paper";

/**
 * A small handful of paper confetti for the moment the work is done and paid: a few dozen
 * pastel scraps that pop up, then flutter down with air drag and a gentle sway, and are gone.
 * One instanced mesh, simple physics, nothing running when there's nothing to show.
 */

const COLOURS = ["#c6b8ff", "#a3e4c2", "#abd0ff", "#ffd96e", "#ffc09c", "#c6b8ff", "#5b34e6"];
const COUNT = 42;

interface Piece {
  p: Vector3;
  v: Vector3;
  spin: Vector3;
  rot: Euler;
  phase: number;
  life: number;
  size: number;
}

export function makeConfetti(light: Light) {
  const material = paperMaterial(light, { color: "#ffffff", back: "#ffffff", grainScale: 0.4 });
  const mesh = new InstancedMesh(new PlaneGeometry(0.05, 0.07), material, COUNT);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const tint = new Color();
  for (let i = 0; i < COUNT; i++)
    mesh.setColorAt(i, tint.set(COLOURS[i % COLOURS.length] ?? "#fff"));
  const pieces: Piece[] = Array.from({ length: COUNT }, () => ({
    p: new Vector3(),
    v: new Vector3(),
    spin: new Vector3(),
    rot: new Euler(),
    phase: 0,
    life: 0,
    size: 1,
  }));
  const m = new Matrix4();
  const q = new Quaternion();
  const s = new Vector3();
  let alive = 0;

  return {
    mesh,
    /** Pop from a point (in the mesh's space). */
    burst(at: Vector3) {
      for (const [i, c] of pieces.entries()) {
        const a = (i / COUNT) * Math.PI * 2 + Math.random() * 0.4;
        const out = 0.6 + Math.random() * 1.1;
        c.p.copy(at);
        c.v.set(Math.cos(a) * out, 2.2 + Math.random() * 1.6, Math.sin(a) * out * 0.6 + 0.3);
        c.spin.set(Math.random() * 9 - 4.5, Math.random() * 9 - 4.5, Math.random() * 6 - 3);
        c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        c.phase = Math.random() * Math.PI * 2;
        c.life = 2.4 + Math.random() * 1.2;
        c.size = 0.7 + Math.random() * 0.6;
      }
      alive = COUNT;
      mesh.visible = true;
    },
    update(dt: number, t: number) {
      if (!alive) return;
      alive = 0;
      for (const [i, c] of pieces.entries()) {
        c.life -= dt;
        if (c.life > 0) alive++;
        const drag = Math.exp(-2.6 * dt);
        c.v.multiplyScalar(drag);
        c.v.y -= 3.2 * dt;
        c.v.x += Math.sin(t * 3 + c.phase) * 0.9 * dt;
        c.p.addScaledVector(c.v, dt);
        if (c.p.y < 0.01) {
          // Landed: it lies on the floor and fades a little sooner.
          c.p.y = 0.01;
          c.v.set(0, 0, 0);
          c.spin.set(0, 0, 0);
          c.rot.x = -Math.PI / 2;
          c.life = Math.min(c.life, 0.6);
        }
        c.rot.x += c.spin.x * dt;
        c.rot.y += c.spin.y * dt;
        c.rot.z += c.spin.z * dt;
        const k = Math.max(0, Math.min(1, c.life / 0.6)) * c.size;
        q.setFromEuler(c.rot);
        mesh.setMatrixAt(i, m.compose(c.p, q, s.setScalar(k)));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (!alive) mesh.visible = false;
    },
  };
}

export type Confetti = ReturnType<typeof makeConfetti>;
