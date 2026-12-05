/**
 * An escrow's timing is chosen by the buyer inside the EscrowAuth it signs; the contract only
 * insists on `deliverBy > startsAt` and its own maximums. So before an agent works it checks the
 * escrow it was handed has the terms it offered: an undo window no longer than offered (a
 * lookup: none, the answer is already in the buyer's hands), a delivery window no shorter, and
 * a review at least as long. Anything else is refused and the escrow refunded.
 */
export interface OfferedTerms {
  undoSeconds: number;
  deliverWithinSeconds: number;
  reviewSeconds: number;
}

export interface EscrowTiming {
  startsAt: bigint;
  deliverBy: bigint;
  reviewSeconds: number;
}

const UNDO_SLACK = 30; // clocks (Hedera's, ours) and the time between settling and booking
const LOOKUP_UNDO_SLACK = 10; // a lookup has no undo: the answer is returned right after settling
// The buyer signs deliverBy from its own clock before paying; the contract sets startsAt when the
// payment settles, seconds later. An honest escrow's window is short by that settle time.
const DELIVER_SLACK = 120;
const REVIEW_MAX_FACTOR = 4; // a longer review only delays our pay: allowed up to this many times

/** Why these terms are not the ones offered, or null when they are. `lookup`: no undo at all. */
export function termsProblem(
  escrow: EscrowTiming,
  offered: OfferedTerms,
  opts: { lookup?: boolean; nowSeconds?: number } = {},
): string | null {
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const startsAt = Number(escrow.startsAt);
  const deliverBy = Number(escrow.deliverBy);
  const undo = opts.lookup ? 0 : offered.undoSeconds;
  const slack = opts.lookup ? LOOKUP_UNDO_SLACK : UNDO_SLACK;
  if (startsAt > now + undo + slack)
    return opts.lookup
      ? "undo window: a lookup is answered at once, so it takes no undo window"
      : `undo window longer than offered (${offered.undoSeconds}s)`;
  if (deliverBy < startsAt + offered.deliverWithinSeconds - DELIVER_SLACK)
    return `delivery window shorter than offered (${offered.deliverWithinSeconds}s)`;
  if (escrow.reviewSeconds < offered.reviewSeconds)
    return `review window shorter than offered (${offered.reviewSeconds}s)`;
  if (escrow.reviewSeconds > offered.reviewSeconds * REVIEW_MAX_FACTOR)
    return `review window longer than allowed (${offered.reviewSeconds * REVIEW_MAX_FACTOR}s)`;
  return null;
}
