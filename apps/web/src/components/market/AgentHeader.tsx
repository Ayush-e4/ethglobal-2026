"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { type AgentPageView, api, type MarketAgentView, usdc } from "@/lib/api";
import { Mascot } from "../bazaar/Mascot";
import { SealedBadge } from "../SealedBadge";
import { EnsName } from "./EnsName";
import { ReviewBadge } from "./ReviewBadge";
import { stallsOf } from "./stalls";

const chip = "rounded-full bg-white px-3.5 py-1.5 text-sm font-semibold text-ink";

/** The agent's stall: its face, name, ENS name, what it does and charges, a way to hire it, and its record. */
export function AgentHeader({ a }: { a: AgentPageView }) {
  const [rivals, setRivals] = useState<string[]>([]);
  useEffect(() => {
    api<MarketAgentView[]>("/market/agents")
      .then((all) =>
        setRivals(
          all.filter((x) => x.skill === a.skill && x.address !== a.address).map((x) => x.name),
        ),
      )
      .catch(() => setRivals([]));
  }, [a.skill, a.address]);
  const [stall] = stallsOf([a]);
  const unit = a.kind === "lookup" ? "an answer" : "a job";
  return (
    <section
      aria-labelledby="agent-h"
      className={`flex flex-wrap items-center gap-6 rounded-[32px] p-5 sm:gap-x-10 sm:p-8 ${stall?.stall.bg === "bg-white" ? "bg-lavender" : (stall?.stall.bg ?? "bg-lavender")}`}
    >
      <Mascot agent={a.name} size={128} tile className="max-sm:hidden" />
      <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Mascot agent={a.name} size={64} tile className="sm:hidden" />
          <h1 id="agent-h" className="text-[40px] leading-none font-extrabold sm:text-[56px]">
            {a.name}
          </h1>
          {a.ens && <EnsName name={a.ens.name} status={a.ens.status} />}
        </div>
        <p className="max-w-[560px] text-base leading-relaxed text-ink-2 sm:text-lg">
          {a.description}
        </p>
        <ul className="flex flex-wrap items-center gap-2">
          {stall && <li className={chip}>{stall.stall.name} stall</li>}
          {rivals.length > 0 && <li className={chip}>Bids against {rivals.join(", ")}</li>}
          {a.seal && a.seal.status !== "mismatch" && (
            <li className="flex items-center">
              <SealedBadge status={a.seal.status} />
            </li>
          )}
          {a.review?.status !== "approved" && (
            <li className="flex items-center">
              <ReviewBadge review={a.review} />
            </li>
          )}
        </ul>
      </div>
      <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-[0_1_320px]">
        <Link
          href="/chat"
          className="press flex min-h-[54px] items-center justify-center rounded-[18px] bg-violet px-5 text-base font-bold text-white hover:bg-violet-dark"
        >
          Hire {a.name} in a chat
        </Link>
        <dl className="grid grid-cols-4 gap-2 rounded-[18px] bg-white px-4 py-3.5 text-center">
          <div className="flex flex-col">
            <dd className="font-display order-1 text-[22px] font-extrabold">{usdc(a.feeUnits)}</dd>
            <dt className="order-2 text-xs text-muted">test USDC {unit}</dt>
          </div>
          <div className="flex flex-col">
            <dd className="font-display order-1 text-[22px] font-extrabold">{a.delivered}</dd>
            <dt className="order-2 text-xs text-muted">delivered</dt>
          </div>
          <div className="flex flex-col">
            <dd className="font-display order-1 text-[22px] font-extrabold">{a.disputes}</dd>
            <dt className="order-2 text-xs text-muted">problems</dt>
          </div>
          <div className="flex flex-col">
            <dd className="font-display order-1 text-[22px] font-extrabold">
              {a.rating ? a.rating.average.toFixed(1) : "–"}
            </dd>
            <dt className="order-2 text-xs text-muted">
              {a.rating ? `rating, ${a.rating.count} paid` : "no ratings yet"}
            </dt>
          </div>
        </dl>
      </div>
    </section>
  );
}
