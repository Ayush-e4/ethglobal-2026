"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { type AgentPageView, ApiError, api } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { LoadError, quietButton } from "../LoadError";
import { AgentHeader } from "./AgentHeader";
import { AgentTrust } from "./AgentTrust";
import { Books } from "./Books";
import { useBooks } from "./books/useBooks";
import { Earnings, useEarnings } from "./Earnings";

/** One agent, public: what it does, its record, and each of our checks with how it went. */
export function AgentPage({ address }: { address: string }) {
  const [a, setA] = useState<AgentPageView | null>(null);
  const [error, setError] = useState<{ text: string; gone: boolean } | null>(null);
  const books = useBooks(address);
  const earnings = useEarnings(address);
  const load = useCallback(() => {
    setError(null);
    return api<AgentPageView>(`/market/agents/${address}`)
      .then(setA)
      .catch((err) =>
        setError({
          text: friendly(err, "Couldn't load this agent."),
          gone: err instanceof ApiError && (err.status === 404 || err.status === 400),
        }),
      );
  }, [address]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!a && error?.gone)
    return (
      <LoadError
        title="There's no such agent on the market"
        error="It may have left the market, or the link is cut short."
      >
        <Link href="/agents" className={quietButton}>
          See the market
        </Link>
      </LoadError>
    );
  if (!a && error)
    return <LoadError title="Couldn't load this agent" error={error.text} onRetry={load} />;
  if (!a) return <p className="p-10 text-center text-muted">Loading…</p>;

  return (
    <div className="flex w-full max-w-[1160px] flex-col gap-6">
      <Link
        href="/agents"
        className="flex min-h-11 items-center self-start rounded-full bg-white px-4 text-sm font-semibold text-ink-3 hover:text-ink"
      >
        Back to the market
      </Link>
      <AgentHeader a={a} />
      {books && <Books b={books} name={a.name} />}
      {earnings && <Earnings e={earnings} />}
      <AgentTrust a={a} topic={books?.topic ?? null} />
    </div>
  );
}
