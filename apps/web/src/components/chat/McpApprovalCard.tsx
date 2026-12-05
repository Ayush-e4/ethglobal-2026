"use client";

import { type McpApprovalCard as McpApprovalData, mcpApprovalText } from "@app/shared";
import { useState } from "react";
import { ShieldIcon } from "../icons";
import type { CardCtx } from "./Cards";

/**
 * The assistant wants to run a tool on one of your connected MCP servers, and that tool asks
 * first. Shows the server, the tool and what it would send (the model's words, clipped), with
 * Approve or Decline; the answer goes as your next message ("Yes, run …"). Only the latest reply's
 * card can be answered; once the chat moves on, an unanswered one counts as declined.
 */
export function McpApprovalCard({ card, ctx }: { card: McpApprovalData; ctx: CardCtx }) {
  const [sent, setSent] = useState<boolean | null>(null); // the answer given here
  const answer = (approve: boolean) => {
    if (!ctx.onApproval) return;
    setSent(approve);
    ctx.onApproval(mcpApprovalText(card.server, card.tool, approve), {
      requestId: card.requestId,
      approve,
    });
  };
  const waiting = ctx.latest !== false && sent === null && !!ctx.onApproval;

  return (
    <section
      aria-label={`Approve ${card.tool} on ${card.server}`}
      className="flex flex-col gap-3 rounded-2xl border border-warm-line bg-warm p-4 sm:p-[18px]"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-[30px] flex-none items-center justify-center rounded-full border border-warm-line bg-saffron-soft text-saffron-ink"
        >
          <ShieldIcon size={16} />
        </span>
        <span className="text-[15px] font-bold [overflow-wrap:anywhere]">
          Run <span className="font-mono">{card.tool}</span> on {card.server}?
        </span>
      </div>
      {card.arguments && card.arguments !== "{}" && (
        <pre className="max-h-40 overflow-auto rounded-lg border border-warm-line bg-white px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">
          {card.arguments}
        </pre>
      )}
      <p className="text-[13px] leading-relaxed text-[#5C3A00]">
        One of your connected tools. What it sends back is outside information: the assistant reads
        it, but won't pay anyone because of it.
      </p>
      {waiting ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={ctx.busy}
            onClick={() => answer(true)}
            className="press flex min-h-11 items-center justify-center rounded-xl bg-teal px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            Approve
          </button>
          <button
            type="button"
            disabled={ctx.busy}
            onClick={() => answer(false)}
            className="press flex min-h-11 items-center justify-center rounded-xl border border-line-2 bg-white px-4 text-sm font-semibold disabled:opacity-50"
          >
            Decline
          </button>
        </div>
      ) : (
        <p role="status" className="text-sm text-muted">
          {sent === true
            ? "Approved."
            : sent === false
              ? "Declined."
              : "Answered, or no longer waiting."}
        </p>
      )}
    </section>
  );
}
