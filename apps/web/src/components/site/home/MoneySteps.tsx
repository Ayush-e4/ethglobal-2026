import { Band, SectionHead } from "./Band";

const STEPS = [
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

/** 02: the money's path, in four steps. */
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
      <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-5 p-0">
        {STEPS.map((s, i) => (
          <li
            key={s.title}
            data-reveal
            className={`flex flex-col gap-3 rounded-[28px] p-[26px] md:min-h-[220px] ${s.bg}`}
          >
            <span aria-hidden className="font-display text-[44px] leading-none font-extrabold">
              {i + 1}
            </span>
            <span className="font-display text-[22px] font-bold">{s.title}</span>
            <span className="text-[15px] leading-normal text-ink-3">{s.text}</span>
          </li>
        ))}
      </ol>
    </Band>
  );
}
