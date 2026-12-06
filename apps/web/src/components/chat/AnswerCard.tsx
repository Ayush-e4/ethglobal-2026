import type { Card } from "@app/shared";
import { hashscanTx } from "@/lib/api";
import { testUsdc } from "@/lib/bids";
import { Mascot } from "../bazaar/Mascot";
import { SealedBadge } from "../SealedBadge";
import { Details, Fact } from "./Details";

/** A lookup agent's answer: the answer, big; who answered and what it cost, small; the rest in Details. */
export function AnswerCard({ card }: { card: Extract<Card, { type: "answer" }> }) {
  return (
    <section
      aria-label={card.title}
      className="flex flex-col gap-2 rounded-[28px] bg-mint p-3 sm:p-[18px]"
    >
      <p className="font-display rounded-[22px] bg-white px-4 py-4 text-[22px] leading-snug font-bold break-words text-ink sm:text-2xl">
        {card.title}
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[13px] font-semibold text-mint-ink">
        <Mascot agent={card.agentName} size={28} />
        <span>{card.agentName}</span>
        <span aria-hidden>·</span>
        <span>{testUsdc(card.feeUnits)} test USDC</span>
      </div>
      <Details>
        {card.lines.length > 0 && (
          <dl className="flex flex-col gap-1">
            {card.lines.map((l) => (
              <div key={l.label} className="flex flex-wrap items-baseline gap-x-2">
                <dt className="text-muted">{l.label}</dt>
                <dd className="min-w-0 font-semibold text-ink-2 [overflow-wrap:anywhere]">
                  {l.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <Fact label="Source">{card.source}</Fact>
        {card.choice && (
          <p>
            {card.choice.considered > 1 && !card.choice.named
              ? `Picked from ${card.choice.considered} agents. `
              : ""}
            {card.choice.why}
            {card.choice.others.length > 0 &&
              ` Not picked: ${card.choice.others
                .map((o) => `${o.agent} (${testUsdc(o.feeUnits)} test USDC)`)
                .join(", ")}.`}
          </p>
        )}
        {card.sealed && (
          <span className="self-start">
            <SealedBadge status={card.sealed} />
          </span>
        )}
        <a
          href={hashscanTx(card.payTx)}
          target="_blank"
          rel="noreferrer noopener"
          className="flex min-h-11 items-center self-start font-bold text-violet underline underline-offset-2"
        >
          The payment on Hedera
        </a>
      </Details>
    </section>
  );
}
