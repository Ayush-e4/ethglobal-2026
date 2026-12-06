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
  box: { x: number; y: number; s: number; wide?: boolean };
  /** The payout pill: under the box unless given its own place. */
  paid: { y: number; x?: number; w?: number; s?: number };
  /** The coin's path to the well: an arc up, or down the right margin first (`hug`). */
  arc: { lift: number; hug?: boolean };
};

export const CARD = { w: 720, h: 190 };
export const BOX = { w: 460, h: 330 };
export const BOX_WIDE = { w: 720, h: 180 };
/** The round well in the escrow box where the coin lands and the tick appears. */
export const WELL = 104;

/** Where the well's centre is, in scene pixels. */
export function wellCentre(L: Layout) {
  const { x, y, s, wide } = L.box;
  if (wide) return { x: x + (BOX_WIDE.w - 40 - WELL / 2) * s, y: y + (BOX_WIDE.h / 2) * s };
  // Tall box: the well and the two lines (about 52 + 6 + 32) are centred together.
  const stack = WELL + 26 + 90;
  return { x: x + (BOX.w / 2) * s, y: y + ((BOX.h - stack) / 2 + WELL / 2) * s };
}

export const LANDSCAPE: Layout = {
  w: 1600,
  h: 900,
  ask: { y: 110, s: 1 },
  card: { x: 150, s: 1, slots: [310, 526] },
  box: { x: 1000, y: 310, s: 1 },
  paid: { y: 680 },
  arc: { lift: 120 },
};

export const SQUARE: Layout = {
  w: 1080,
  h: 1080,
  ask: { y: 48, s: 1.15 },
  card: { x: 108, s: 1.2, slots: [190, 438] },
  box: { x: 108, y: 700, s: 1.2, wide: true },
  paid: { x: 108, w: 864, y: 950, s: 1.05 },
  arc: { lift: 0, hug: true },
};
