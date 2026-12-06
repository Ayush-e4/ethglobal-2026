"use client";

import type { Card } from "@app/shared";
import { useEffect, useRef, useState } from "react";
import { ApiError, api, type HireView } from "@/lib/api";
import { testUsdc } from "@/lib/bids";
import { celebrate } from "@/lib/native/celebrate";
import { haptic } from "@/lib/native/haptics";
import { Mascot } from "../bazaar/Mascot";
import { SealedBadge } from "../SealedBadge";
import { CancelBooking } from "../trips/CancelBooking";
import { ApprovalCard } from "./ApprovalCard";
import type { CardCtx } from "./Cards";
import { Details } from "./Details";
import { HireGlance, Timeline } from "./HireProgress";
import { FINAL, hireExtras, hireGlance, hireSteps, type Status } from "./hire-steps";
import { LiveShot } from "./LiveShot";
import { PaymentReceipt } from "./PaymentReceipt";
import { RateAgent } from "./RateAgent";
import { ReportProblem } from "./ReportProblem";
import { UndoRing } from "./UndoRing";

type HireCardData = Extract<Card, { type: "hire" }>;
const left = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000));
/** The undo window's length: from the hire to the end of undo. */
const windowSecs = (from: string, to: string) =>
  Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * A hired agent, live. The fee is held on Hedera, not paid; until the undo window ends you can
 * undo and nothing is done. Then the agent does the job, the chat gets the result reference, and
 * Hedera pays the agent by itself once the review window ends. Undo works from any card, not only
 * the latest one: the window is short and the concierge may still be writing.
 */
export function HireCard({ card, ctx }: { card: HireCardData; ctx: CardCtx }) {
  const [hire, setHire] = useState<HireView | null>(null);
  const [gone, setGone] = useState(false); // the server doesn't know this hire any more
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  // A watching agent keeps working after it's paid: keep following it while it watches.
  const done = gone || (!!hire && FINAL.includes(hire.status) && !hire.watching);

  useEffect(() => {
    if (done) return; // a finished hire never changes: stop polling and ticking
    let stop = false;
    const load = () =>
      api<HireView[]>(`/chats/${ctx.chatId}/hires`)
        .then((all) => {
          if (stop) return;
          const h = all.find((x) => x.id === card.hireId);
          if (h) setHire(h);
          else setGone(true);
        })
        .catch(() => {}); // a blip: the next poll tries again
    void load();
    let n = 0;
    const t = setInterval(() => {
      tick((x) => x + 1); // the countdown
      if (++n % 3 === 0) void load();
    }, 1000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [card.hireId, ctx.chatId, done]);

  const undo = async () => {
    setCancelling(true);
    setError(null);
    try {
      setHire(
        await api<HireView>(`/chats/${ctx.chatId}/hires/${card.hireId}/cancel`, {
          method: "POST",
        }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Try again.");
    } finally {
      setCancelling(false);
    }
  };

  const status: Status = hire?.status ?? "held";
  // Done while you watched (held → done): the burst, from this card, and a buzz on Android.
  // A hire that was already done when the chat opened stays quiet.
  const root = useRef<HTMLElement>(null);
  const was = useRef<Status | null>(null);
  useEffect(() => {
    if (!hire) return;
    if (was.current === "held" && (status === "delivered" || status === "released")) {
      celebrate(root.current);
      haptic("success");
    }
    was.current = status;
  }, [hire, status]);
  const name = hire?.agentName ?? "The agent";
  const total = testUsdc(BigInt(card.feeUnits) + BigInt(hire?.priceUnits ?? "0"));
  const secs = left(hire?.undoUntil ?? card.undoUntil);
  const canUndo = status === "held" && secs > 0 && !gone;

  const [demo, setDemo] = useState<string | null>(null);
  const simulateDrop = async () => {
    setDemo("Telling the agent the price dropped…");
    try {
      const r = await api<{ rebook: unknown | null }>(
        `/chats/${ctx.chatId}/hires/${card.hireId}/demo-drop`,
        { method: "POST" },
      );
      setDemo(
        r.rebook
          ? "The agent found it cheaper and redid it. The chat says so in a moment."
          : "The agent checked: not cheaper enough to redo this time.",
      );
    } catch (err) {
      setDemo(err instanceof ApiError ? err.message : "That didn't work.");
    }
  };

  const payTx = card.payTx || hire?.payTx || null;
  const steps = hireSteps({
    status,
    hire,
    name,
    paid: !!payTx,
    canUndo,
    undoLeft: clock(secs),
    undoUntil: hire?.undoUntil ?? card.undoUntil,
  });
  const extras = hireExtras(hire, name);
  const glance = hireGlance({ status, hire, name, canUndo, gone });
  const finished = status === "delivered" || status === "released";

  return (
    <section
      ref={root}
      aria-label={`Hired ${name}`}
      className="flex flex-col gap-3 rounded-[28px] bg-side p-3 sm:p-[18px]"
    >
      <div className="flex items-center gap-3 px-1 pt-1">
        <Mascot agent={name} size={40} />
        <span className="font-display min-w-0 flex-1 text-lg leading-snug font-bold">
          {card.title}
        </span>
        <span className="font-display flex-none text-lg font-extrabold">
          {total}
          <span className="ml-1 font-sans text-xs font-semibold text-ink-3">test USDC</span>
        </span>
      </div>
      <HireGlance glance={glance} />
      {status === "held" && !canUndo && !gone && (
        <>
          <LiveShot chatId={ctx.chatId} hireId={card.hireId} agentName={name} />
          <ApprovalCard chatId={ctx.chatId} hireId={card.hireId} active />
        </>
      )}
      {canUndo && (
        <button
          type="button"
          disabled={cancelling}
          onClick={undo}
          className="press flex min-h-12 items-center justify-center gap-2 self-start rounded-[14px] border-2 border-bad bg-white px-4 text-[15px] font-bold text-bad disabled:opacity-50"
        >
          <UndoRing
            secs={secs}
            total={hire ? windowSecs(hire.createdAt, hire.undoUntil ?? card.undoUntil) : undefined}
          />
          {cancelling ? "Undoing…" : `Undo (${clock(secs)})`}
        </button>
      )}
      {hire?.canSimulateDrop && (
        <div className="flex flex-wrap items-center gap-2 rounded-[18px] bg-butter px-3 py-2">
          <button
            type="button"
            onClick={simulateDrop}
            className="flex min-h-11 items-center rounded-[14px] bg-white px-3 text-[13px] font-bold"
          >
            Simulate a price drop (demo)
          </button>
          <span className="text-xs text-butter-ink">
            {demo ?? "Sandbox prices don't move: this pretends the room got ₹800 cheaper."}
          </span>
        </div>
      )}
      {hire?.canReport && hire.reviewUntil && (
        <ReportProblem
          path={`/chats/${ctx.chatId}/hires/${card.hireId}`}
          reviewUntil={hire.reviewUntil}
          onReported={setHire}
        />
      )}
      {hire?.canCancelBooking && (
        <CancelBooking
          path={`/chats/${ctx.chatId}/hires/${card.hireId}`}
          agentName={name}
          onCancelled={setHire}
        />
      )}
      {finished && (
        <RateAgent path={`/chats/${ctx.chatId}/hires/${card.hireId}/rating`} agentName={name} />
      )}
      {error && <p className="text-xs text-bad">{error}</p>}
      <Details>
        {card.sealed && (
          <span className="self-start">
            <SealedBadge status={card.sealed} />
          </span>
        )}
        <PaymentReceipt
          feeUnits={card.feeUnits}
          priceUnits={hire?.priceUnits ?? null}
          payTx={payTx}
          status={status}
          name={name}
          undo={canUndo}
        />
        <Timeline label="Every step" steps={steps} />
        {extras.length > 0 && <Timeline label="Along the way" steps={extras} />}
        {finished && (
          <a
            href={`/receipts/${card.hireId}`}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 items-center self-start font-bold text-violet underline underline-offset-2"
          >
            Receipt anyone can check
          </a>
        )}
      </Details>
    </section>
  );
}
