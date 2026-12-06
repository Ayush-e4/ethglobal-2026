import {
  BoxGeometry,
  Color,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  type ShaderMaterial,
  type Texture,
  Vector3,
} from "three";
import { blockFace, deliveredCard, type Face } from "./labels";
import { type Light, paperMaterial } from "./paper";
import { makeShadow, makeSlip, openSlip, type Slip } from "./props";
import type { StoryState } from "./state";

/**
 * The chain at the front of the stage: folded paper blocks in a row, labelled Hedera. The fourth
 * block drops in and becomes the escrow contract (it turns violet, lifts, shows a lock and the
 * amount, and a ring timer runs round it: the undo window, then the review); the delivery's hash
 * lands as the fifth; the payout as the sixth. Blocks fall with gravity and bounce once; the coin
 * flies on a ballistic arc (constant speed across, a parabola up and down).
 */

export const BLOCK = 0.28;
const GAP = 0.36;
export const SLOTS = [0, 1, 2, 3, 4, 5].map((k) => new Vector3((k - 2.5) * GAP, 0, 2.45));
export const CONTRACT = 3;
export const DELIVERED = 4;
const KINDS: Face[] = ["block", "block", "block", "contract", "delivered", "paid"];
const COLOURS = ["#f1edff", "#f1edff", "#f1edff", "#ffffff", "#ffffff", "#dcf5e8"];
const WHITE = new Color("#ffffff");
const VIOLET = new Color("#5b34e6");
const LIFT = 0.16;
const RING_SEGMENTS = 64;

interface Block {
  group: Group;
  mats: ShaderMaterial[];
  face: ReturnType<typeof blockFace>;
  shadow: Mesh;
  y: number;
  v: number;
  shown: boolean;
  tilt: number;
}

export interface Chain {
  group: Group;
  blocks: Block[];
  links: Mesh[];
  lid: Group;
  ring: Mesh;
  track: Mesh;
  card: Slip;
  textures: Texture[];
}

export function buildChain(light: Light, shadowTex: Texture): Chain {
  const group = new Group();
  const textures: Texture[] = [];
  const box = new BoxGeometry(BLOCK, BLOCK, BLOCK);
  const facePlane = new PlaneGeometry(BLOCK * 0.94, BLOCK * 0.94);
  const blocks = KINDS.map((kind, k) => {
    const face = blockFace(kind, 41207 + k);
    textures.push(face.tex);
    const color = COLOURS[k] ?? "#ffffff";
    const body = paperMaterial(light, { color, back: color, grainScale: 1.2 });
    const front = paperMaterial(light, { color, back: color, map: face.tex, grainScale: 1.2 });
    const g = new Group();
    const cube = new Mesh(box, body);
    cube.position.y = BLOCK / 2;
    const plate = new Mesh(facePlane, front);
    plate.position.set(0, BLOCK / 2, BLOCK / 2 + 0.003);
    g.add(cube, plate);
    const shadow = makeShadow(shadowTex, 0.62);
    group.add(g, shadow);
    const tilt = [0.05, -0.04, 0.03, 0, -0.03, 0.04][k] ?? 0;
    return { group: g, mats: [body, front], face, shadow, y: 0, v: 0, shown: k < 3, tilt };
  });

  // The contract's lid, hinged along the back of its top, so it can open by itself.
  const contract = blocks[CONTRACT] as Block;
  const lid = new Group();
  lid.position.set(0, BLOCK, -BLOCK / 2);
  const lidMesh = new Mesh(new BoxGeometry(BLOCK * 1.05, 0.04, BLOCK * 1.05), contract.mats[0]);
  lidMesh.position.set(0, 0.02, BLOCK * 0.525);
  lid.add(lidMesh);
  contract.group.add(lid);

  // The ring timer: a faint full track, and the arc that fills clockwise from the top.
  const ringGeo = new RingGeometry(0.29, 0.315, RING_SEGMENTS, 1, Math.PI / 2, Math.PI * 2);
  const ring = new Mesh(
    ringGeo,
    new MeshBasicMaterial({ color: "#f2a33a", transparent: true, opacity: 0, depthWrite: false }),
  );
  ring.scale.x = -1;
  const track = new Mesh(
    ringGeo,
    new MeshBasicMaterial({ color: "#5b34e6", transparent: true, opacity: 0, depthWrite: false }),
  );
  group.add(track, ring);

  // Paper strips linking each block to the next.
  const linkMat = paperMaterial(light, { color: "#d9d2f2", back: "#d9d2f2" });
  const linkGeo = new BoxGeometry(1, 0.035, 0.06);
  const links = [0, 1, 2, 3, 4].map(() => {
    const m = new Mesh(linkGeo, linkMat);
    group.add(m);
    return m;
  });

  const cardTex = deliveredCard();
  textures.push(cardTex);
  const card = makeSlip(light, 0.66, 0.25, cardTex);
  openSlip(card, 1);
  group.add(card.group);
  group.position.x = -(1 - 2.5) * GAP;
  return { group, blocks, links, lid, ring, track, card, textures };
}

const { clamp, smoothstep } = MathUtils;
const a = new Vector3();
const b = new Vector3();

/** A ballistic hop from `from` to `to`, at time p (0 to 1) of the flight, peaking `h` above the line. */
export function arc(from: Vector3, to: Vector3, p: number, h: number, out: Vector3) {
  return out.lerpVectors(from, to, p).setY(out.y + 4 * h * p * (1 - p));
}

/** Where the coin goes in and comes out: just over the contract's lid. */
export function contractTop(c: Chain, out: Vector3) {
  const g = (c.blocks[CONTRACT] as Block).group;
  return out
    .copy(g.position)
    .add(c.group.position)
    .setY(g.position.y + BLOCK + 0.08);
}

/** One frame of the chain: blocks falling into place, the contract, its timer, the delivery card. */
export function moveChain(c: Chain, s: StoryState, chest: Vector3, dt: number, t: number) {
  const away = 1 - s.scroll;
  // The chain keeps itself centred as it grows (and as the new blocks fold away again).
  const n = 3 + (Math.round(s.blocks) - 3) * (1 - s.fade);
  c.group.position.x = MathUtils.damp(c.group.position.x, -((n - 1) / 2 - 2.5) * GAP, 3.5, dt);
  for (const [k, bl] of c.blocks.entries()) {
    const present = k < Math.round(s.blocks);
    if (present && !bl.shown) {
      bl.shown = true;
      bl.y = k < 3 ? 0 : 1.15;
      bl.v = 0;
    } else if (!present) bl.shown = false;
    // Gravity, and one soft bounce on landing.
    bl.v -= 9.8 * dt;
    bl.y += bl.v * dt;
    if (bl.y < 0) {
      bl.y = 0;
      bl.v = bl.v < -0.7 ? -bl.v * 0.28 : 0;
    }
    const slot = SLOTS[k] ?? a.set(0, 0, 0);
    const lift = k === CONTRACT ? LIFT * smoothstep(s.lock, 0, 1) * (1 - s.fade) : 0;
    const bob = k === CONTRACT ? Math.sin(t * 1.8) * 0.012 * s.lock : 0;
    bl.group.position.set(slot.x, bl.y + lift + bob, slot.z);
    bl.group.rotation.set(0, bl.tilt, 0);
    const size = (k >= 3 ? 1 - s.fade : 1) * away;
    bl.group.visible = bl.shown && size > 0.01;
    bl.group.scale.setScalar(Math.max(0.001, size));
    bl.shadow.position.set(slot.x, 0.002, slot.z);
    const high = bl.y + lift;
    (bl.shadow.material as MeshBasicMaterial).opacity = bl.group.visible
      ? 0.16 * size * clamp(1 - high * 0.9, 0.25, 1)
      : 0;
  }

  // The contract: violet as it locks; the lid lifts when it pays.
  const ct = c.blocks[CONTRACT] as Block;
  for (const m of ct.mats)
    (m.uniforms.uColor as { value: Color }).value.lerpColors(WHITE, VIOLET, s.lock);
  ct.face.set(s.lock < 0.45 ? "blank" : s.open > 0.25 ? "open" : "locked");
  // The lid lifts and tips back a little: the contract, opening by itself.
  const o = smoothstep(s.open, 0, 1);
  c.lid.position.y = BLOCK + 0.13 * o;
  c.lid.rotation.set(-0.5 * o, 0, 0.12 * o);

  // The ring timer, round the contract.
  const timing = s.review > 0 ? s.review : s.undo;
  const on = s.undo > 0 && (s.review > 0 || s.undo < 0.999) ? 1 : 0;
  const shown = s.lock * (1 - s.open) * on * away * (1 - s.fade);
  c.ring.position.set(
    ct.group.position.x,
    ct.group.position.y + BLOCK / 2,
    ct.group.position.z - BLOCK / 2 - 0.02,
  );
  c.track.position.copy(c.ring.position);
  c.ring.geometry.setDrawRange(0, Math.round(timing * RING_SEGMENTS) * 6);
  const rm = c.ring.material as MeshBasicMaterial;
  rm.color.set(s.review > 0 ? "#5b34e6" : "#f2a33a");
  rm.opacity = 0.95 * shown;
  (c.track.material as MeshBasicMaterial).opacity = 0.14 * shown;
  c.ring.visible = shown > 0.01;
  c.track.visible = shown > 0.01;

  // Links between neighbours that are both down.
  for (const [k, link] of c.links.entries()) {
    const l = c.blocks[k] as Block;
    const r = c.blocks[k + 1] as Block;
    link.visible = l.group.visible && r.group.visible && l.y < 0.05 && r.y < 0.05;
    if (!link.visible) continue;
    a.copy(l.group.position).setY(l.group.position.y + BLOCK * 0.5);
    b.copy(r.group.position).setY(r.group.position.y + BLOCK * 0.5);
    link.position.lerpVectors(a, b, 0.5);
    link.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
    link.scale.set(Math.max(0.001, a.distanceTo(b) - BLOCK * 0.9), 1, 1);
    link.scale.multiplyScalar(Math.min(l.group.scale.x, r.group.scale.x));
  }

  // The delivery card: from the winner to where its block will land.
  const d = s.deliver;
  c.card.group.visible = d > 0.002 && d < 0.998 && away > 0.05;
  if (c.card.group.visible) {
    b.copy(SLOTS[DELIVERED] ?? a)
      .add(c.group.position)
      .setY(1.0);
    arc(chest, b, d, 0.35, c.card.group.position);
    c.card.group.rotation.set(-0.08, 0, Math.sin(d * Math.PI) * 0.25);
    c.card.group.scale.setScalar(
      Math.max(0.001, smoothstep(d, 0, 0.15) * (0.75 + 0.25 * d) * away),
    );
  }
}
