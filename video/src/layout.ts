/**
 * Where things sit, for the wide cut (1600x900, for the press kit and the demo) and
 * the square one (1080x1080, the one the home page plays). Cards and the box are
 * designed once at a base size and scaled, so both cuts share every detail.
 */
export type Layout = {
  w: number;
  h: number;
  /** Top of the request bubble, and how much to scale it. */
  ask: { y: number; s: number };
  /** Bid cards: left edge, scale (base card is 720x190), and the y of the two ranked slots. */
  card: { x: number; s: number; slots: [number, number] };
  /** The escrow box (base 460x330) and the payout pill under it. */
  box: { x: number; y: number; s: number };
  /** The payout pill: under the box unless given its own place. */
  paid: { y: number; x?: number; w?: number; s?: number };
  /** The coin's path to the box: how far it arcs up (wide cut) or out to the right (tall cut). */
  arc: { lift: number; bulge: number };
};

export const CARD = { w: 720, h: 190 };
export const BOX = { w: 460, h: 330 };

export const LANDSCAPE: Layout = {
  w: 1600,
  h: 900,
  ask: { y: 110, s: 1 },
  card: { x: 150, s: 1, slots: [310, 526] },
  box: { x: 1000, y: 310, s: 1 },
  paid: { y: 680 },
  arc: { lift: 120, bulge: 0 },
};

export const SQUARE: Layout = {
  w: 1080,
  h: 1080,
  ask: { y: 56, s: 1.15 },
  card: { x: 108, s: 1.2, slots: [200, 448] },
  box: { x: 108, y: 716, s: 0.95 },
  paid: { x: 585, w: 387, y: 830, s: 0.95 },
  arc: { lift: 60, bulge: 0 },
};
