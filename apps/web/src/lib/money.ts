import type { HireView } from "./api";

type Status = HireView["status"];
export type Tone = "now" | "ok" | "calm" | "bad";

/**
 * Where the money is, in one plain sentence, and what the user can do about it. `undo` is true
 * while the undo window is open (status "held" before the agent starts).
 */
export function moneyLine(
  status: Status,
  name: string,
  o: { undo?: boolean } = {},
): [string, Tone] {
  switch (status) {
    case "paying":
      return [
        "Your payment is going into escrow on Hedera. Nothing has been paid to anyone yet.",
        "now",
      ];
    case "held":
      return o.undo
        ? [
            `Your money is in escrow, not with ${name}. You can undo now and get all of it back.`,
            "calm",
          ]
        : [
            `Your money is still in escrow while ${name} works. It's only paid once the job is done.`,
            "calm",
          ];
    case "delivered":
      return [
        `${name} delivered. Your money stays in escrow during the review window: report a problem and it's frozen, say nothing and Hedera pays ${name}.`,
        "calm",
      ];
    case "released":
      return [
        `The review window passed, so Hedera paid ${name} by itself. Nothing more to do.`,
        "ok",
      ];
    case "cancelled":
      return [
        "You undid it: your money went back to your wallet in full and nothing was done.",
        "calm",
      ];
    case "refunded":
      return ["Refunded: your money is back in your wallet.", "calm"];
    case "disputed":
      return [
        `Your report froze the money in escrow. ${name} can't be paid until it's sorted out.`,
        "bad",
      ];
    case "failed":
      return ["It didn't go through, and nothing was paid. You can ask again.", "bad"];
  }
}

export const TONE_CLASS: Record<Tone, string> = {
  now: "text-saffron-ink",
  ok: "text-ok",
  calm: "text-teal",
  bad: "text-bad",
};
