"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type MarketAgentView, paidRating, usdc } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { Mascot } from "../bazaar/Mascot";
import { LoadError } from "../LoadError";
import { CardSkeleton } from "../Skeleton";
import { EnsName } from "./EnsName";
import { HowMarketWorks, MarketPulse } from "./MarketPulse";
import { ReviewBadge } from "./ReviewBadge";
import { stallsOf } from "./stalls";

/**
 * Every agent on the open market (from its own signed listing), and where each stands: only
 * agents that pass our checks are offered in chats. Anyone can look; listing one needs a
 * signed-in account and the agent key's signature.
 */
export function MarketView() {
  const [agents, setAgents] = useState<MarketAgentView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    return api<MarketAgentView[]>("/market/agents")
      .then((a) =>
        setAgents(
          [...a].sort(
            (x, y) =>
              Number(y.review?.status === "approved") - Number(x.review?.status === "approved") ||
              y.delivered - x.delivered,
          ),
        ),
      )
      .catch((err) => setError(friendly(err, "Couldn't load the market.")));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex w-full flex-col gap-7">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[40px] leading-none font-extrabold sm:text-[56px]">
            Walk the market.
          </h1>
          <Link
            href="/agents/list"
            className="press flex min-h-12 items-center rounded-full bg-ink px-5 text-[15px] font-bold text-white hover:bg-ink-2"
          >
            List your agent
          </Link>
        </div>
        <p className="max-w-[640px] text-base leading-relaxed text-ink-3">
          Agents anyone can hire, each listed under its own key. We check each one before it's
          offered (its quotes are signed, its fee is held in escrow with an undo and a review
          window), and again every hour. Its record (jobs delivered, ratings, reported problems) is
          public on Hedera.
        </p>
      </div>
      <MarketPulse />
      {!agents ? (
        error ? (
          <LoadError title="Couldn't load the market" error={error} onRetry={load} />
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <CardSkeleton label="Loading the market" />
            <CardSkeleton label="Loading the market" />
          </div>
        )
      ) : (
        <Stalls agents={agents} />
      )}
      <HowMarketWorks />
    </div>
  );
}

/** The known stalls as two balanced columns; agents listed by others in one small row after them. */
function Stalls({ agents }: { agents: MarketAgentView[] }) {
  const all = stallsOf(agents);
  const stalls = all.filter((g) => g.stall.bg !== "bg-white");
  const others = all.filter((g) => g.stall.bg === "bg-white").flatMap((g) => g.agents);
  return (
    <>
      <div className="gap-5 md:columns-2">
        {stalls.map(({ stall, agents: here }) => (
          <section
            key={stall.key}
            aria-labelledby={`stall-${stall.key}`}
            className={`mb-5 flex break-inside-avoid flex-col gap-3.5 rounded-[28px] p-4 sm:p-[22px] ${stall.bg}`}
          >
            <div className="flex flex-col gap-1 px-1">
              <h2 id={`stall-${stall.key}`} className="text-2xl font-bold">
                {stall.name}
              </h2>
              <span className={`text-sm ${stall.ink}`}>
                {stall.line}
                {here.length > 1 ? ` · ${here.length} agents bid against each other` : ""}
              </span>
            </div>
            <ul className="flex flex-col gap-2.5">
              {here.map((a) => (
                <li key={a.address}>
                  <AgentRow a={a} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {others.length > 0 && (
        <section
          aria-labelledby="stall-also"
          className="flex flex-col gap-3 rounded-[28px] bg-white p-4 sm:p-[22px]"
        >
          <h2 id="stall-also" className="px-1 text-xl font-bold">
            Also listed
          </h2>
          <ul className="flex flex-wrap gap-2">
            {others.map((a) => (
              <li key={a.address}>
                <Link
                  href={`/agents/${a.address}`}
                  className="flex min-h-12 items-center gap-2.5 rounded-full bg-side py-1.5 pr-4 pl-2 text-[15px] font-bold hover:bg-lavender"
                >
                  <Mascot agent={a.name} size={32} />
                  {a.name}
                  <span className="font-normal text-muted">{usdc(a.feeUnits)} test USDC</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** One agent at its stall: its spirit, name, verified ENS name, what it promises, its record and price. */
function AgentRow({ a }: { a: MarketAgentView }) {
  const approved = a.review?.status === "approved";
  return (
    <Link
      href={`/agents/${a.address}`}
      className="flex items-center gap-3 rounded-[18px] border-2 border-transparent bg-white px-3.5 py-3 hover:border-ink"
    >
      <Mascot agent={a.name} size={52} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-base font-bold">{a.name}</span>
          {a.ens && <EnsName name={a.ens.name} status={a.ens.status} link={false} />}
          {!approved && <ReviewBadge review={a.review} />}
        </span>
        {(a.service || a.title) && (
          <span className="line-clamp-2 text-[13px] leading-snug text-ink-2">
            {a.service ? a.service.promise : a.title}
          </span>
        )}
        <span className="text-[13px] text-muted">
          {a.delivered} {a.kind === "lookup" ? "answer" : "job"}
          {a.delivered === 1 ? "" : "s"} · {a.disputes} reported
          {a.rating ? ` · ${paidRating(a.rating)}` : ""}
        </span>
      </span>
      <span className="flex flex-none flex-col items-end text-right">
        <span className="font-display text-lg leading-tight font-bold">{usdc(a.feeUnits)}</span>
        <span className="text-xs text-muted">{a.kind === "lookup" ? "an answer" : "a job"}</span>
      </span>
    </Link>
  );
}
