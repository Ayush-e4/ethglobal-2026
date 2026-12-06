/** When each beat of the loop happens, in frames at 30 fps. The loop is 9 seconds, blank at both ends. */
export const FPS = 30;
export const LENGTH = 270;

export const T = {
  ask: 12, // the request bubble
  quill: 40, // Quill's bid arrives
  scout: 54, // Scout's bid arrives
  rank: 96, // the ranking settles: Scout to the top
  tags: 110, // Best value, Cheapest
  box: 118, // the escrow box
  coin: 140, // Scout's price leaves the card
  drop: 172, // ... and drops into escrow
  done: 192, // the work is delivered
  paid: 212, // Hedera pays Scout
  leave: 238, // everything eases away
  gone: 262, // blank again, so the loop is seamless
} as const;
