import type { Card } from "@app/shared";
import { deliveredLine, whyAgent } from "@/lib/agent-copy";
import { paidRating, shortAddress, usdc } from "@/lib/api";
import { EnsName } from "../market/EnsName";

const SKILL_TONE: Record<string, string> = {
  flights: "bg-[#EEEAF8] text-[#4E3D8F]",
  hotels: "bg-teal-soft text-teal",
};
const initials = (name: string) =>
  name
    .split(/[\s·]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

/** "From the market": each agent with its verified ENS name, fee, record and why it was picked. */
export function AgentsCard({ card }: { card: Extract<Card, { type: "agents" }> }) {
  return (
    <section
      aria-label="Agents on the market"
      className="overflow-hidden rounded-2xl border border-line"
    >
      <div className="flex items-center gap-2.5 bg-side px-4 py-3 text-[13px] font-semibold">
        From the market{card.skill !== "all" ? ` · ${card.skill}` : ""}
        <span className="ml-auto font-normal text-ink-3">
          {card.agents.every((a) => a.kind === "lookup") ? "fee per lookup" : "fee per job"}
        </span>
      </div>
      <ul>
        {card.agents.map((a) => {
          const delivered = deliveredLine(a);
          return (
            <li
              key={`${a.agent}-${a.skill}`}
              className="flex flex-wrap items-center gap-3 border-t border-[#F1EEE8] px-4 py-3.5"
            >
              <span
                aria-hidden
                className={`flex size-[34px] flex-none items-center justify-center rounded-[10px] text-xs font-bold ${SKILL_TONE[a.skill] ?? "bg-bubble text-ink-2"}`}
              >
                {initials(a.name)}
              </span>
              <span className="flex min-w-0 flex-[1_1_220px] flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-sm font-semibold">{a.name}</span>
                  {a.ens && a.ensStatus && <EnsName name={a.ens} status={a.ensStatus} />}
                  {a.model && (
                    <span className="rounded-full bg-teal-soft px-2 py-px text-[11px] font-semibold text-teal">
                      {a.model}
                    </span>
                  )}
                </span>
                <span className="text-xs text-muted">{a.description}</span>
                <span className="text-xs text-ink-3">
                  <span className="font-semibold">Why this agent?</span> {whyAgent(a)}
                </span>
                {delivered && (
                  <span className="text-[11px] text-muted">
                    {delivered}, on its public record
                    {a.disputes ? ` · ${a.disputes} reported` : ""}
                    {a.rating && ` · ${paidRating(a.rating)}`}
                  </span>
                )}
              </span>
              <span className="flex flex-col items-end gap-0.5">
                <span className="font-mono text-[13px]">
                  {usdc(a.priceUnits)} USDC{a.kind === "lookup" ? " a lookup" : ""}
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
