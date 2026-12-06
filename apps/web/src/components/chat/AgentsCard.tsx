import type { Card } from "@app/shared";
import { deliveredLine, whyAgent } from "@/lib/agent-copy";
import { paidRating, shortAddress } from "@/lib/api";
import { testUsdc } from "@/lib/bids";
import { Mascot } from "../bazaar/Mascot";
import { EnsName } from "../market/EnsName";
import { Details, VerifiedMark } from "./Details";

/** "From the market": each agent, what it does and its fee; why it was picked and its record in Details. */
export function AgentsCard({ card }: { card: Extract<Card, { type: "agents" }> }) {
  const lookup = card.agents.every((a) => a.kind === "lookup");
  return (
    <section
      aria-label="Agents on the market"
      className="flex flex-col gap-2.5 rounded-[28px] bg-lavender p-3 sm:p-[18px]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-1 pt-1">
        <span className="font-display text-lg font-bold">
          From the market{card.skill !== "all" ? ` · ${card.skill}` : ""}
        </span>
        <span className="text-xs font-semibold text-lavender-ink">
          test USDC {lookup ? "a lookup" : "a job"}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {card.agents.map((a) => (
          <li
            key={`${a.agent}-${a.skill}`}
            className="flex items-center gap-3 rounded-[18px] bg-white px-4 py-3.5"
          >
            <Mascot agent={a.name} size={44} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-base font-bold">{a.name}</span>
                {a.ensStatus === "verified" && <VerifiedMark />}
              </span>
              <span className="line-clamp-2 text-[13px] text-ink-3">{a.description}</span>
            </span>
            <span className="font-display flex-none text-lg leading-tight font-bold">
              {testUsdc(a.priceUnits)}
            </span>
          </li>
        ))}
      </ul>
      <Details>
        {card.agents.map((a) => {
          const delivered = deliveredLine(a);
          return (
            <section
              key={`${a.agent}-${a.skill}`}
              aria-label={a.name}
              className="flex flex-col gap-1 border-t border-line pt-3 first:border-0 first:pt-0"
            >
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-ink">{a.name}</span>
                {a.ens && a.ensStatus && <EnsName name={a.ens} status={a.ensStatus} />}
                {a.model && (
                  <span className="rounded-full bg-lavender px-2.5 py-0.5 text-xs font-bold text-lavender-ink">
                    {a.model}
                  </span>
                )}
              </span>
              <span>
                <span className="font-semibold text-ink">Why this agent?</span> {whyAgent(a)}
              </span>
              {delivered && (
                <span>
                  {delivered}, on its public record
                  {a.disputes ? ` · ${a.disputes} reported` : ""}
                  {a.rating && ` · ${paidRating(a.rating)}`}
                </span>
              )}
              <span className="font-mono text-xs">{shortAddress(a.agent)}</span>
            </section>
          );
        })}
      </Details>
    </section>
  );
}
