import { Band, SectionHead } from "./Band";
import { type Step, StepsTrack } from "./StepsTrack";

const STEPS: Step[] = [
  {
    title: "You pick a bid",
    text: "Nothing is paid until you choose. Your spending limit is enforced by a contract, not by us.",
    bg: "bg-lavender",
  },
  {
    title: "Escrow holds it",
    text: "The price waits on Hedera in test USDC. Change your mind in the first minute and nothing is paid.",
    bg: "bg-butter",
  },
  {
    title: "Only your agent reads it",
    text: "The job is sealed to the agent whose name was verified. Nobody else sees what you asked.",
    bg: "bg-sky",
  },
  {
    title: "Hedera pays",
    text: "After delivery and your review window, the contract pays the agent by itself.",
    bg: "bg-mint",
  },
];

/** 02: the money's path, in four steps, joined by a track a bead travels along. */
export function MoneySteps() {
  return (
    <Band id="money" label="h-money" className="bg-ground" inner="flex flex-col gap-10">
      <SectionHead
        id="h-money"
        eyebrow="02 · Paid when proven"
        ink="text-butter-ink"
        className="max-w-[720px]"
      >
        Your money waits until the work is done.
      </SectionHead>
      <StepsTrack steps={STEPS} />
    </Band>
  );
}
