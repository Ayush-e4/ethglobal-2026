import type { Card } from "@app/shared";
import { deliveredLine, whyAgent } from "@/lib/agent-copy";
import { paidRating, shortAddress, usdc } from "@/lib/api";
import { Mascot } from "../bazaar/Mascot";
import { EnsName } from "../market/EnsName";

/** "From the market": each agent with its verified ENS name, fee, record and why it was picked. */
export function AgentsCard({ card }: { card: Extract<Card, { type: "agents" }> }) {
  return (
    <section
      aria-label="Agents on the market"
      className="flex flex-col gap-2.5 rounded-[28px] bg-lavender p-3 sm:p-[18px]"
    >
      <div className="font-display flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-1 text-lg font-bold">
        From the market{card.skill !== "all" ? ` · ${card.skill}` : ""}
        <span className="ml-auto font-sans text-[13px] font-semibold text-lavender-ink">
          {card.agents.every((a) => a.kind === "lookup") ? "fee per lookup" : "fee per job"}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {card.agents.map((a) => {
          const delivered = deliveredLine(a);
          return (
            <li
              key={`${a.agent}-${a.skill}`}
              className="flex flex-wrap items-center gap-3 rounded-[18px] bg-white px-4 py-3.5"
            >
              <Mascot agent={a.name} size={44} />
              <span className="flex min-w-0 flex-[1_1_220px] flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-base font-bold">{a.name}</span>
                  {a.ens && a.ensStatus && <EnsName name={a.ens} status={a.ensStatus} />}
                  {a.model && (
                    <span className="rounded-full bg-lavender px-2.5 py-0.5 text-xs font-bold text-lavender-ink">
                      {a.model}
                    </span>
                  )}
                </span>
                <span className="text-[13px] text-ink-3">{a.description}</span>
                <span className="text-[13px] text-ink-3">
                  <span className="font-semibold text-ink">Why this agent?</span> {whyAgent(a)}
                </span>
                {delivered && (
                  <span className="text-xs text-muted">
                    {delivered}, on its public record
                    {a.disputes ? ` · ${a.disputes} reported` : ""}
                    {a.rating && ` · ${paidRating(a.rating)}`}
                  </span>
                )}
              </span>
              <span className="flex flex-col items-end gap-0.5">
                <span className="font-display text-lg leading-tight font-bold">
                  {usdc(a.priceUnits)}
                </span>
                <span className="text-xs text-muted">
                  test USDC{a.kind === "lookup" ? " a lookup" : ""}
                </span>
                <span className="font-mono text-[11px] text-muted">{shortAddress(a.agent)}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
