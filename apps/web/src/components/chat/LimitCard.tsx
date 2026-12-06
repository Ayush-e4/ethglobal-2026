"use client";

import type { Card } from "@app/shared";
import { useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { testUsdc } from "@/lib/bids";
import { cancelled, withFaceId } from "@/lib/passkey";
import { getStanding } from "@/lib/standing";
import { Mascot } from "../bazaar/Mascot";
import { CheckIcon } from "../icons";
import type { CardCtx } from "./Cards";
import { Details } from "./Details";

type LimitCardData = Extract<Card, { type: "limit" }>;
type Live = { payee: string; expiresAt: string };

/**
 * Before the concierge pays an agent from your own wallet: a spending limit for that agent in
 * this chat, approved with Face ID. Hedera enforces it. Once approved, the job carries on.
 */
export function LimitCard({ card, ctx }: { card: LimitCardData; ctx: CardCtx }) {
  const [state, setState] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  // Reopening the chat: a live limit for this agent means this card was already approved (for a
  // standing order: it no longer waits for one, as an older limit may have run out).
  useEffect(() => {
    let stop = false;
    const order = card.standingOrderId;
    (order
      ? getStanding(order).then((o) => o.status !== "paused" && o.status !== "proposed")
      : api<Live[]>(`/chats/${ctx.chatId}/limits`).then((all) =>
          all.some((l) => l.payee.toLowerCase() === card.payee.toLowerCase()),
        )
    )
      .then((covered) => {
        if (covered && !stop) setState((s) => (s === "idle" ? "done" : s));
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [ctx.chatId, card.payee, card.standingOrderId]);

  const approve = async () => {
    setState("working");
    setError(null);
    try {
      const path = `/chats/${ctx.chatId}/limits`;
      const order = card.standingOrderId;
      await withFaceId(`${path}/face-id`, { payee: card.payee, standingOrderId: order }, path);
      setState("done");
      // A standing order's limit starts it (Start, sent again); anything else carries on in words.
      if (order && ctx.onStanding) ctx.onStanding(card.reply, { id: order, start: true });
      else ctx.onReply(card.reply);
    } catch (err) {
      setState("idle");
      setError(
        cancelled(err)
          ? "The Face ID prompt was closed. Try again when you're ready."
          : err instanceof ApiError
            ? err.message
            : "Couldn't set the limit. Try again.",
      );
    }
  };

  const budget = testUsdc(card.budgetUnits);
  return (
    <section
      aria-label="Approve a spending limit"
      className="flex flex-col gap-3 rounded-[28px] bg-butter p-4 sm:p-5"
    >
      <div className="flex items-center gap-3">
        <Mascot agent={card.agentName} size={40} />
        <span className="font-display text-lg leading-snug font-bold">
          Allow up to {budget} test USDC for {card.agentName}?
        </span>
      </div>
      {state === "done" ? (
        <p role="status" className="flex min-h-11 items-center gap-2 text-sm font-semibold text-ok">
          <CheckIcon size={16} /> Approved
        </p>
      ) : (
        <button
          type="button"
          onClick={approve}
          disabled={state === "working" || ctx.busy}
          className="press flex min-h-12 items-center justify-center self-start rounded-[14px] bg-violet px-5 text-[15px] font-bold text-white hover:bg-violet-dark disabled:opacity-50"
        >
          {state === "working" ? "Waiting for Face ID…" : "Approve with Face ID"}
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <Details>
        <p>
          A spending limit in this chat: up to {budget} test USDC in fees from your wallet, at most{" "}
          {testUsdc(card.capUnits)} a payment, only to {card.agentName}, for {card.hours} hours.
          Hedera enforces it: nobody can spend past it
          {card.standingOrderId ? "." : ", and you can still undo each payment during its window."}
        </p>
        <p>
          {card.standingOrderId
            ? `This is your standing order's budget. Approving starts it: each run pays ${card.agentName} its fee within this limit, and you can stop it any time.`
            : `Approving only sets the ceiling; no money moves until you choose a job. Each job's fee goes into escrow first, and ${card.agentName} is paid only after the work is done.`}
        </p>
      </Details>
    </section>
  );
}
