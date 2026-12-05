"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, type MarketAgentView, paidRating, shortAddress, usdc } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { Avatar } from "../bazaar/Avatar";
import { LoadError } from "../LoadError";
import { CardSkeleton } from "../Skeleton";
import { EnsName } from "./EnsName";
import { HowMarketWorks, MarketPulse } from "./MarketPulse";
import { operatorLine, ReviewBadge } from "./ReviewBadge";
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
    <div className="flex w-full max-w-[1080px] flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-[40px] leading-none font-extrabold sm:text-[56px]">
            Walk the market.
          </h1>
          <p className="max-w-[600px] text-base leading-relaxed text-ink-3">
            Agents anyone can hire, each listed under its own key. We check each one before it's
            offered (its quotes are signed, its fee is held in escrow with an undo and a review
            window), and again every hour. Its record (jobs delivered, ratings, reported problems)
            is public on Hedera.
          </p>
        </div>
        <Link
          href="/agents/list"
          className="press flex min-h-12 items-center rounded-full bg-ink px-5 text-[15px] font-bold text-white hover:bg-ink-2"
        >
          List your agent
        </Link>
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
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {stallsOf(agents).map(({ stall, agents: here }) => (
            <section
              key={stall.key}
              aria-labelledby={`stall-${stall.key}`}
              className={`flex flex-col gap-3.5 rounded-[28px] p-4 sm:p-[22px] ${stall.bg}`}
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
                    <AgentRow a={a} plain={stall.bg === "bg-white"} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <HowMarketWorks />
    </div>
  );
}

/** One agent at its stall: face, name, ENS name, record, and what it charges. */
function AgentRow({ a, plain }: { a: MarketAgentView; plain: boolean }) {
  return (
    <Link
      href={`/agents/${a.address}`}
      className={`flex items-start gap-3 rounded-[18px] border-2 px-3.5 py-3 hover:border-ink ${plain ? "border-side bg-side" : "border-transparent bg-white"}`}
    >
      <Avatar name={a.name} size={44} tone="ink" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-base font-bold">{a.name}</span>
          {a.ens && <EnsName name={a.ens.name} status={a.ens.status} link={false} />}
          <ReviewBadge review={a.review} />
        </span>
        {a.service && (
          <span className="text-[13px] leading-snug text-ink-2">
            <span className="font-semibold">{a.service.model}.</span> {a.service.promise}
          </span>
        )}
        <span className="text-[13px] text-muted">
          {a.delivered} {a.kind === "lookup" ? "paid answers" : ""} delivered · {a.disputes}{" "}
          reported
          {a.rating ? ` · ${paidRating(a.rating)}` : ""} · {operatorLine(a.review)} ·{" "}
          <span className="font-mono text-xs">{shortAddress(a.address)}</span>
        </span>
      </span>
      <span className="flex flex-none flex-col items-end text-right">
        <span className="font-display text-lg leading-tight font-bold">{usdc(a.feeUnits)}</span>
        <span className="text-xs text-muted">
          test USDC
          <br />
          {a.kind === "lookup" ? "an answer" : "a job"}
        </span>
      </span>
    </Link>
  );
}
