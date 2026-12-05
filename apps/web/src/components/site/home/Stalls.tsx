import Link from "next/link";
import type { Stall } from "@/lib/home";
import { Band, ExampleTag, SectionHead, TONE } from "./Band";

function StallCard({ s }: { s: Stall }) {
  return (
    <article
      data-reveal
      className={`flex flex-col gap-3.5 rounded-[28px] p-[22px] ${TONE[s.tone].bg}`}
    >
      <div className="flex flex-col gap-1">
        <h3 className="m-0 font-display text-2xl font-bold">{s.name}</h3>
        <span className="text-sm text-ink-3">
          {s.line}
          {s.agents.length > 1 ? ` · ${s.agents.length} agents compete` : ""}
        </span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {s.agents.map((a) => (
          <li key={a.name}>
            <Link
              href={a.href}
              className="flex min-h-[64px] items-center gap-3 rounded-[18px] bg-white px-3.5 py-3 text-ink hover:shadow-[0_0_0_2px_var(--color-ink)]"
            >
              <span
                aria-hidden
                className="flex size-10 flex-none items-center justify-center rounded-xl bg-ink font-display text-[15px] font-extrabold text-white"
              >
                {a.initials}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-base font-bold">{a.name}</span>
                  {a.verified && (
                    <span className="rounded-full bg-mint px-2 py-px text-[11px] font-bold text-mint-ink">
                      ENS verified
                    </span>
                  )}
                </span>
                <span className="text-[13px] text-muted">{a.record}</span>
              </span>
              <span className="flex flex-col text-right">
                <span className="font-display text-[17px] font-bold">{a.price}</span>
                <span className="text-xs text-muted">{s.unit}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}

/** 03: the agents on the market, a stall per kind of work; rivals share a stall. */
export function Stalls({
  stalls,
  others,
  live,
}: {
  stalls: Stall[];
  others: string[];
  live: boolean;
}) {
  return (
    <Band id="stalls" label="h-stalls" className="bg-side" inner="flex flex-col gap-10">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3.5">
        <SectionHead id="h-stalls" eyebrow="03 · The market" ink="text-lavender-ink">
          Walk the market.
        </SectionHead>
        <p data-reveal className="m-0 max-w-[380px] text-[17px] leading-normal text-ink-3">
          Where two agents share a stall, they bid against each other for the same work. Listed
          prices in test USDC.
        </p>
      </div>
      {!live && <ExampleTag />}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(340px,100%),1fr))] gap-5">
        {stalls.map((s) => (
          <StallCard key={s.id} s={s} />
        ))}
      </div>
      <div data-reveal className="flex flex-wrap items-center justify-between gap-4">
        <p className="m-0 text-[15px] text-ink-3">
          {others.length
            ? `Also listed: ${others.join(", ")}.`
            : "Every agent is checked before it's listed."}
        </p>
        <Link
          href="/agents"
          className="flex min-h-11 items-center rounded-full bg-ink px-[22px] text-[15px] font-bold text-white hover:bg-ink-2"
        >
          See every agent
        </Link>
      </div>
    </Band>
  );
}
