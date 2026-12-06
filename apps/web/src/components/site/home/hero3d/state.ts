import { Vector3 } from "three";

/**
 * The story's dials, nearly every one a plain number from 0 to 1 that GSAP tweens and the scene
 * reads each frame. Keeping the "what's happening" here, apart from the "how it moves", lets the
 * story be a simple timeline while springs, gravity and drift keep the motion alive between beats.
 */
export interface StoryState {
  /** The request card: 0 still at its source (the box), 1 arrived and open over the stage. */
  slip: number;
  /** The request going to the winner (the job is sealed to it). */
  take: number;
  /**
   * Each spirit's bid: its signed price tag folded out, its step towards you, its ENS name tag
   * shown, and the name check (0 pending, 1 done: a green tick, or a red cross for a mismatch).
   */
  bids: { tag: number; fwd: number; name: number; check: number }[];
  /** Which spirit is picked, and the ring under it. */
  chosen: number;
  pick: number;
  /** How many blocks the chain has (whole numbers): 3, then the contract, delivery, payout. */
  blocks: number;
  /** The appended blocks folding away at the end of a loop (1 gone). */
  fade: number;
  /** The fourth block becoming the escrow contract: violet, a lock, the amount. */
  lock: number;
  /** The buyer's coin, from the request into the contract. */
  coin: number;
  /** The contract's ring timer: the undo window, then the review window. */
  undo: number;
  review: number;
  /** The "delivered" card, from the winner to the chain. */
  deliver: number;
  /** The contract opening by itself, and the coin going to the winner. */
  open: number;
  pay: number;
  /** The picked spirit at work, and happy at the end. */
  work: number;
  happy: number;
  /** Where eyes go: to the request, to the picked one, or to the box someone's typing in. */
  lookSlip: number;
  lookChosen: number;
  attention: number;
  /** Which caption is showing (an index into CAPTIONS), or -1 for none. */
  caption: number;
  /** How far the hero has scrolled away (0 in view, 1 gone). */
  scroll: number;
  /** How far the stage sinks over that scroll (scene units): half the hero's height, so it lingers. */
  drift: number;
  /** Points the scene measures from the page: where the request comes from, where the box is. */
  source: Vector3;
  input: Vector3;
}

export function makeState(): StoryState {
  return {
    slip: 0,
    take: 0,
    bids: [0, 1, 2, 3].map(() => ({ tag: 0, fwd: 0, name: 0, check: 0 })),
    chosen: 1,
    pick: 0,
    blocks: 3,
    fade: 0,
    lock: 0,
    coin: 0,
    undo: 0,
    review: 0,
    deliver: 0,
    open: 0,
    pay: 0,
    work: 0,
    happy: 0,
    lookSlip: 0,
    lookChosen: 0,
    attention: 0,
    caption: -1,
    scroll: 0,
    drift: 0,
    source: new Vector3(-3.2, 2.2, -0.5),
    input: new Vector3(-3, 0.6, 1),
  };
}

/** The resting values (bids, blocks and caption aside), for tweening back to calm. */
export const CALM = {
  slip: 0,
  take: 0,
  pick: 0,
  lock: 0,
  coin: 0,
  undo: 0,
  review: 0,
  deliver: 0,
  open: 0,
  pay: 0,
  work: 0,
  happy: 0,
  lookSlip: 0,
  lookChosen: 0,
  attention: 0,
};
