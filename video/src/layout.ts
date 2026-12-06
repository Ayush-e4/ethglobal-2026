/**
 * Where things sit, for the wide cut (1600x900) and the tall one (1080x1350). Cards and the box are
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
  paid: { y: number };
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

export const PORTRAIT: Layout = {
  w: 1080,
  h: 1350,
  ask: { y: 64, s: 1.25 },
  card: { x: 90, s: 1.25, slots: [236, 500] },
  box: { x: 264, y: 790, s: 1.2 },
  paid: { y: 1206 },
  arc: { lift: 0, bulge: 230 },
};
