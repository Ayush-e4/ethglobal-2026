import { Vector3 } from "three";

/**
 * The story's dials, every one a plain number from 0 to 1 that GSAP tweens and the scene reads
 * each frame. Keeping the "what's happening" here, apart from the "how it moves", lets the story
 * be a simple timeline while springs and drift keep the motion alive between its beats.
 */
export interface StoryState {
  /** The job slip: 0 still at its source (the box), 1 arrived and open over the stage. */
  slip: number;
  /** The slip going to the picked spirit (it took the job). */
  take: number;
  /** Each spirit's bid: its price tag folded out, and its step towards you. */
  bids: { tag: number; fwd: number }[];
  /** Which spirit is picked, and the ring under it. */
  chosen: number;
  pick: number;
  /** The escrow: the envelope there, the coin dropped in, the flap shut, the seal on. */
  env: number;
  coin: number;
  shut: number;
  seal: number;
  /** The coin going from the envelope to the picked spirit. */
  pay: number;
  /** The picked spirit at work, and happy at the end. */
  work: number;
  happy: number;
  /** Where eyes go: to the slip, to the picked one, or to the box someone's typing in. */
  lookSlip: number;
  lookChosen: number;
  attention: number;
  /** How far the hero has scrolled away (0 in view, 1 gone). */
  scroll: number;
  /** How far the stage sinks over that scroll (scene units): half the hero's height, so it lingers. */
  drift: number;
  /** Points the scene measures from the page: where the slip comes from, where the box is. */
  source: Vector3;
  input: Vector3;
}

export function makeState(): StoryState {
  return {
    slip: 0,
    take: 0,
    bids: [0, 1, 2, 3].map(() => ({ tag: 0, fwd: 0 })),
    chosen: 1,
    pick: 0,
    env: 0,
    coin: 0,
    shut: 0,
    seal: 0,
    pay: 0,
    work: 0,
    happy: 0,
    lookSlip: 0,
    lookChosen: 0,
    attention: 0,
    scroll: 0,
    drift: 0,
    source: new Vector3(-3.2, 2.2, -0.5),
    input: new Vector3(-3, 0.6, 1),
  };
}

/** The resting values (bids aside), for tweening back to calm. */
export const CALM = {
  slip: 0,
  take: 0,
  pick: 0,
  env: 0,
  coin: 0,
  shut: 0,
  seal: 0,
  pay: 0,
  work: 0,
  happy: 0,
  lookSlip: 0,
  lookChosen: 0,
  attention: 0,
};
