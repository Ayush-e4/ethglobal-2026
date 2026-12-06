import { Group, Mesh, type MeshBasicMaterial, PlaneGeometry, type Texture, Vector3 } from "three";
import type { StallTone } from "./bus";
import { buildChain, type Chain } from "./chain";
import { type Confetti, makeConfetti } from "./confetti";
import { nameTag } from "./labels";
import { makeGrain, makeLight, paperMaterial } from "./paper";
import {
  makeCoin,
  makeFloor,
  makeRing,
  makeShadow,
  makeSlip,
  type Slip,
  shadowTexture,
} from "./props";
import { makeSpirit, type Spirit } from "./spirit";
import { priceTexture, slipTexture } from "./text";

/**
 * Everything on the stage, built once: four spirits (one per kind of stall) standing in a shallow
 * arc, each with a signed price tag and an ENS name tag; the request card; the Hedera chain at the
 * front (chain.ts) and the coin; the ring that marks the pick; confetti; soft shadows and a pale
 * pool of light on the floor.
 */

export const STALLS: { tone: StallTone; price: string; name: string; bg: string; ink: string }[] = [
  { tone: "mint", price: "0.0100", name: "swift", bg: "#dcf5e8", ink: "#0b5c3a" },
  { tone: "lavender", price: "0.0137", name: "scout", bg: "#ece7ff", ink: "#2d1785" },
  { tone: "sky", price: "0.0140", name: "quill", bg: "#dcecff", ink: "#123f85" },
  { tone: "butter", price: "0.0175", name: "atlas", bg: "#fff0c2", ink: "#6b4a00" },
];

/** The cheapest bid whose ENS name doesn't match its key: it fails the check and steps back. */
export const MISMATCH = 0;

/** Where each spirit stands: a shallow arc, the outer two a step back. */
export const SPOTS = [
  new Vector3(-1.32, 0, -0.34),
  new Vector3(-0.44, 0, 0.06),
  new Vector3(0.44, 0, 0.06),
  new Vector3(1.32, 0, -0.34),
];

export const SLIP_HOME = new Vector3(0, 1.92, -0.6);

export interface Actor {
  spirit: Spirit;
  tag: Slip;
  /** Its ENS name on a little tag at its feet, and the check drawn on it. */
  name: Mesh;
  check: ReturnType<typeof nameTag>;
  shadow: Mesh;
  hop: { y: number; v: number };
  yaw: number;
  pitch: number;
  blinkAt: number;
}

export interface World {
  stage: Group;
  actors: Actor[];
  slip: Slip;
  setSlipText: (text: string) => void;
  chain: Chain;
  coin: Group;
  ring: Mesh;
  confetti: Confetti;
  dispose: () => void;
}

export function buildWorld(): World {
  const grain = makeGrain();
  const light = makeLight(grain);
  const shadowTex = shadowTexture();
  const stage = new Group();
  const textures: Texture[] = [grain, shadowTex];

  const floor = makeFloor();
  floor.position.set(0, -0.001, 0.1);
  stage.add(floor);

  const nameGeo = new PlaneGeometry(0.74, 0.231);
  const actors = STALLS.map((s, i) => {
    const spirit = makeSpirit(light, s.tone);
    const spot = SPOTS[i] ?? new Vector3();
    spirit.root.position.copy(spot);
    const tex = priceTexture(s.price, s.bg, s.ink);
    textures.push(tex);
    const tag = makeSlip(light, 0.58, 0.29, tex);
    spirit.root.add(tag.group);
    const check = nameTag(s.name);
    textures.push(check.tex);
    const name = new Mesh(
      nameGeo,
      paperMaterial(light, { color: "#ffffff", map: check.tex, grainScale: 1.2 }),
    );
    name.position.set(0, 0.12, 0.3);
    spirit.root.add(name);
    const shadow = makeShadow(shadowTex, 0.95);
    shadow.position.set(spot.x, 0.002, spot.z);
    stage.add(spirit.root, shadow);
    return {
      spirit,
      tag,
      name,
      check,
      shadow,
      hop: { y: 0, v: 0 },
      yaw: 0,
      pitch: 0,
      blinkAt: 1 + i * 1.7,
    };
  });

  const words = slipTexture();
  textures.push(words.tex);
  const slip = makeSlip(light, 1.32, 0.44, words.tex);
  // A soft shadow behind the white slip, so it lifts off the white page like a card.
  const lift = makeShadow(shadowTex, 1.7);
  lift.rotation.x = 0;
  lift.scale.set(1, 0.85, 1);
  lift.position.set(0.03, -0.1, -0.12);
  (lift.material as MeshBasicMaterial).opacity = 0.1;
  slip.group.add(lift);
  stage.add(slip.group);

  const chain = buildChain(light, shadowTex);
  textures.push(...chain.textures);
  const coin = makeCoin(light);
  stage.add(chain.group, coin);

  const ring = makeRing();
  ring.position.y = 0.004;
  stage.add(ring);

  const confetti = makeConfetti(light);
  stage.add(confetti.mesh);

  return {
    stage,
    actors,
    slip,
    setSlipText: words.set,
    chain,
    coin,
    ring,
    confetti,
    dispose() {
      stage.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        (m.material as MeshBasicMaterial).dispose();
      });
      for (const t of textures) t.dispose();
    },
  };
}
