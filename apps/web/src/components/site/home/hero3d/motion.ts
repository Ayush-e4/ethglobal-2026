import { MathUtils, type MeshBasicMaterial, Vector3 } from "three";
import { closeFlap, openSlip } from "./props";
import { foldSpirit, SPIRIT_MID } from "./spirit";
import type { StoryState } from "./state";
import { type Actor, ENVELOPE_HOME, SLIP_HOME, SPOTS, type World } from "./world";

/**
 * How things move between the story's beats: spirits float and sway, hop with real gravity,
 * turn their heads with damping, blink; the slip arcs in and unfolds; the coin drops and flies.
 * Everything eases towards where the story wants it, so nothing ever snaps.
 */

const { clamp, damp, lerp, smoothstep } = MathUtils;
const tmp = new Vector3();
const target = new Vector3();
const from = new Vector3();
const to = new Vector3();
const COIN_MOUTH = new Vector3(0, 0.44, 0.02);
const COIN_INSIDE = new Vector3(0, 0.04, 0.02);

/** Give a spirit a hop (a small jump with real gravity). */
export function hop(a: Actor, strength = 1) {
  if (a.hop.y < 0.02) a.hop.v = 1.45 * strength;
}

export interface Frame {
  dt: number;
  t: number;
  /** The camera's position on the stage, nudged by the pointer: "looking at you". */
  viewer: Vector3;
}

function chestOf(w: World, s: StoryState, out: Vector3) {
  const a = w.actors[s.chosen];
  if (!a) return out.set(0, 0.6, 0);
  return out.copy(a.spirit.root.position).add(tmp.set(0, SPIRIT_MID + 0.05, 0.12));
}

function moveActor(w: World, s: StoryState, a: Actor, i: number, f: Frame) {
  const { dt, t } = f;
  const root = a.spirit.root;
  const spot = SPOTS[i] ?? tmp.set(0, 0, 0);
  const fwd = s.bids[i]?.fwd ?? 0;
  // Scrolling away: one after another, each spirit folds flat, tucks its arms behind, turns
  // edge-on and is gone, like paper put away.
  const gone = clamp((s.scroll - i * 0.05) / 0.55, 0, 1);
  const flat = smoothstep(gone, 0, 0.45);
  const away = smoothstep(gone, 0.45, 1);

  // A hop: up, then gravity, then a soft landing.
  a.hop.v -= 9.5 * dt;
  a.hop.y += a.hop.v * dt;
  if (a.hop.y < 0) {
    a.hop.y = 0;
    a.hop.v = Math.abs(a.hop.v) > 0.4 ? -a.hop.v * 0.22 : 0;
  }
  const float = 0.17 + Math.sin(t * 1.25 + i * 1.7) * 0.035;
  root.position.set(
    lerp(spot.x, spot.x * 0.82, fwd),
    float + a.hop.y + flat * 0.12,
    spot.z + fwd * 0.5,
  );

  // Where the eyes go.
  target.copy(f.viewer).lerp(w.slip.group.position, s.lookSlip);
  if (i !== s.chosen) target.lerp(chestOf(w, s, to), s.lookChosen);
  target.lerp(s.input, s.attention);
  tmp
    .copy(target)
    .sub(root.position)
    .sub(from.set(0, SPIRIT_MID, 0));
  const yaw = clamp(Math.atan2(tmp.x, tmp.z), -0.85, 0.85);
  const pitch = clamp(-Math.atan2(tmp.y, Math.hypot(tmp.x, tmp.z)) * 0.55, -0.32, 0.3);
  a.yaw = damp(a.yaw, yaw, 5, dt);
  a.pitch = damp(a.pitch, pitch, 5, dt);
  const turn = a.spirit.turn;
  turn.rotation.set(
    a.pitch - a.hop.v * 0.03 - flat * 0.15,
    a.yaw * (1 - away) + away * (i < 2 ? -1.45 : 1.45),
    Math.sin(t * 0.9 + i) * 0.035,
  );
  root.scale.setScalar(Math.max(0.001, 1 - smoothstep(gone, 0.7, 1)));

  // Folds: the centre crease relaxes flat as the hero scrolls away; the arms idle, work, flick.
  const working = i === s.chosen ? s.work : 0;
  const idle = 0.32 + Math.sin(t * 1.6 + i * 2) * 0.08 + a.hop.v * 0.12;
  const armL = idle + working * Math.sin(t * 10) * 0.5;
  const armR = idle + working * Math.sin(t * 10 + Math.PI) * 0.5;
  const tuck = smoothstep(gone, 0.15, 0.6);
  foldSpirit(a.spirit, 0.4 * (1 - flat), lerp(armL, -2.95, tuck), lerp(armR, -2.95, tuck));

  // Blinks now and then; happy eyes for the picked one at the end.
  const u = a.spirit.material.uniforms;
  if (t > a.blinkAt + 0.16) a.blinkAt = t + 2.4 + ((i * 7.3 + t * 13.1) % 3.2);
  const b = (t - a.blinkAt) / 0.16;
  (u.uBlink as { value: number }).value = b > 0 && b < 1 ? Math.abs(b * 2 - 1) : 1;
  (u.uHappy as { value: number }).value = i === s.chosen ? s.happy : 0;

  // Its price tag folds out above it and drifts a little.
  const k = s.bids[i]?.tag ?? 0;
  const tag = a.tag.group;
  tag.visible = k > 0.002 && gone < 0.98;
  tag.position.set(0.12, 0.88 + k * 0.2 + Math.sin(t * 1.4 + i) * 0.015, 0.05);
  tag.rotation.set(-0.06, 0, (1 - k) * 0.6 + Math.sin(t * 1.1 + i) * 0.03 + (i - 1.5) * -0.04);
  tag.scale.setScalar(Math.max(0.001, smoothstep(k, 0, 0.45) * (1 - gone)));
  openSlip(a.tag, smoothstep(k, 0.3, 1));

  // A soft shadow that grows lighter as it rises.
  const h = root.position.y;
  a.shadow.position.set(root.position.x, 0.002, root.position.z);
  a.shadow.scale.setScalar(clamp(1 - h * 0.35, 0.4, 1));
  (a.shadow.material as MeshBasicMaterial).opacity = 0.2 * clamp(1 - h * 0.7, 0, 1) * (1 - away);
}

function moveSlip(w: World, s: StoryState, t: number) {
  const g = w.slip.group;
  const k = s.slip * (1 - s.take);
  g.visible = s.slip > 0.002 && s.take < 0.995 && s.scroll < 0.9;
  if (!g.visible) return;
  to.copy(SLIP_HOME).add(tmp.set(0, Math.sin(t * 1.1) * 0.025, 0));
  g.position.copy(s.source).lerp(to, s.slip);
  g.position.y += Math.sin(s.slip * Math.PI) * 0.35;
  if (s.take > 0) g.position.lerp(chestOf(w, s, from), s.take);
  g.rotation.set(
    Math.sin(t * 0.8) * 0.04 - 0.05,
    (1 - s.slip) * -0.9 + s.take * 0.4,
    (1 - s.slip) * 0.35,
  );
  g.scale.setScalar(Math.max(0.001, (0.45 + 0.55 * s.slip) * (1 - s.take) * (1 - s.scroll)));
  openSlip(w.slip, smoothstep(k, 0.5, 1));
}

function moveEscrow(w: World, s: StoryState, t: number) {
  const e = w.envelope.group;
  const k = s.env * (1 - s.scroll);
  e.visible = k > 0.002;
  e.position.copy(ENVELOPE_HOME);
  e.position.y += (1 - s.env) * -0.25 + s.shut * (1 - s.pay) * Math.sin(t * 2) * 0.015;
  e.rotation.set(-0.32, Math.sin(t * 0.7) * 0.06, 0);
  e.scale.setScalar(Math.max(0.001, k * 0.86));
  closeFlap(w.envelope, s.shut);
  w.envelope.seal.scale.setScalar(Math.max(0.001, s.seal));
  w.envelope.seal.visible = s.seal > 0.01;
  (w.envShadow.material as MeshBasicMaterial).opacity = 0.16 * k;
  e.updateMatrix();

  // The coin: from the job slip into the envelope, then (when it's done) out to the picked one.
  const c = w.coin;
  c.visible = s.coin > 0.01 && s.pay < 0.98 && k > 0.01;
  if (!c.visible) return;
  if (s.coin < 0.62) {
    from.copy(SLIP_HOME).add(tmp.set(0, -0.12, 0.3));
    to.copy(COIN_MOUTH).applyMatrix4(e.matrix);
    const p = s.coin / 0.62;
    c.position.copy(from).lerp(to, p);
    c.position.y += Math.sin(p * Math.PI) * 0.18;
  } else {
    const p = (s.coin - 0.62) / 0.38;
    c.position.copy(COIN_MOUTH).lerp(COIN_INSIDE, p).applyMatrix4(e.matrix);
  }
  if (s.pay > 0) {
    from.copy(c.position);
    chestOf(w, s, to);
    c.position.lerpVectors(from, to, s.pay);
    c.position.y += Math.sin(s.pay * Math.PI) * 0.55;
  }
  const settling = s.coin >= 0.999 && s.pay <= 0;
  c.rotation.set(settling ? -0.32 : 0, settling ? 0 : t * 5, 0);
  c.scale.setScalar(Math.max(0.001, smoothstep(s.coin, 0, 0.12) * (1 - s.pay * 0.7)));
}

/** One frame: put everything where the story and the physics say. */
export function animate(w: World, s: StoryState, f: Frame) {
  // The stage lingers as the hero scrolls up (slower than the page), then is put away.
  w.stage.position.y = -s.scroll * s.drift;
  for (const [i, a] of w.actors.entries()) moveActor(w, s, a, i, f);
  moveSlip(w, s, f.t);
  moveEscrow(w, s, f.t);
  const chosen = w.actors[s.chosen]?.spirit.root.position;
  if (chosen) w.ring.position.set(chosen.x, 0.004, chosen.z);
  (w.ring.material as MeshBasicMaterial).opacity = 0.8 * s.pick * (1 - s.scroll);
  w.ring.scale.setScalar(0.75 + 0.25 * s.pick);
  w.confetti.update(f.dt, f.t);
}
