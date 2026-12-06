import type { Card } from "@app/shared";
import { hashscanTx, usdc } from "@/lib/api";
import { testUsdc } from "@/lib/bids";
import { Mascot } from "../bazaar/Mascot";
import { SealedBadge } from "../SealedBadge";

/** A lookup agent's answer: what it found, where from, and its fee's payment on Hedera. */
export function AnswerCard({ card }: { card: Extract<Card, { type: "answer" }> }) {
  return (
    <section
      aria-label={card.title}
      className="flex flex-col gap-2.5 rounded-[28px] bg-mint p-3 sm:p-[18px]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
        <span className="font-display text-lg font-bold">{card.title}</span>
        <span className="ml-auto flex items-center gap-2 text-[13px] font-bold text-mint-ink">
          <Mascot agent={card.agentName} size={30} />
          {card.agentName}
        </span>
      </div>
      <dl className="grid grid-cols-[minmax(84px,auto)_1fr] gap-x-4 gap-y-2 rounded-[22px] bg-white px-4 py-4 text-[15px]">
        {card.lines.map((l) => (
          <div key={l.label} className="contents">
            <dt className="text-muted">{l.label}</dt>
            <dd className="min-w-0 font-semibold break-words">{l.value}</dd>
          </div>
        ))}
      </dl>
      {card.choice && (
        <p className="rounded-[18px] bg-white/70 px-4 py-3 text-[13px] leading-relaxed text-ink-3">
          <span className="font-bold text-ink">
            {card.choice.named
              ? `${card.agentName} answered.`
              : card.choice.considered > 1
                ? `${card.agentName} answered, picked from ${card.choice.considered} agents.`
                : `${card.agentName} answered.`}
          </span>{" "}
          {card.choice.why}
          {card.choice.others.length > 0 &&
            ` Not picked: ${card.choice.others
              .map((o) => `${o.agent} (${testUsdc(o.feeUnits)} test USDC)`)
              .join(", ")}.`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[13px] text-mint-ink">
        <span>From {card.source}</span>
        {card.sealed && <SealedBadge status={card.sealed} />}
        <span className="ml-auto font-semibold">
          Paid {usdc(card.feeUnits)} test USDC ·{" "}
          <a
            href={hashscanTx(card.payTx)}
            target="_blank"
            rel="noreferrer noopener"
            className="font-bold underline underline-offset-2"
          >
            see it on Hedera
          </a>
        </span>
      </div>
    </section>
  );
}
