"use client";

import type { Card, McpApproval, StandingAnswer } from "@app/shared";
import type { AnyCard } from "@/lib/files-card";
import { AgentsCard } from "./AgentsCard";
import { AnswerCard } from "./AnswerCard";
import { FilesCard } from "./FilesCard";
import { HireCard } from "./HireCard";
import { LimitCard } from "./LimitCard";
import { McpApprovalCard } from "./McpApprovalCard";
import { QuotesCard } from "./QuotesCard";
import { ScreenshotsCard } from "./ScreenshotsCard";
import { StandingOrderCard } from "./StandingOrderCard";
import { TravellerCard } from "./TravellerCard";

/** What a card can do: send a reply as the user, and know whether it's the latest one. */
export interface CardCtx {
  chatId: string;
  isDemo: boolean;
  onReply: (text: string) => void;
  busy?: boolean; // only the latest reply's cards can be acted on
  latest?: boolean; // the card is on the newest reply
  onApproval?: (text: string, answer: McpApproval) => void; // a connected tool's Approve / Decline
  onStanding?: (text: string, answer: StandingAnswer) => void; // a standing order's Start / Not now
}

type Of<T extends Card["type"]> = Extract<Card, { type: T }>;

export function CardView({ card, ctx }: { card: AnyCard; ctx: CardCtx }) {
  switch (card.type) {
    case "files":
      return <FilesCard card={card} />;
    case "agents":
      return <AgentsCard card={card} />;
    case "options":
      return <Options card={card} ctx={ctx} />;
    case "quotes":
      return <QuotesCard card={card} ctx={ctx} />;
    case "hire":
      return <HireCard card={card} ctx={ctx} />;
    case "limit":
      return <LimitCard card={card} ctx={ctx} />;
    case "traveller":
      return <TravellerCard card={card} ctx={ctx} />;
    case "sources":
      return <Sources card={card} />;
    case "answer":
      return <AnswerCard card={card} />;
    case "screenshots":
      return <ScreenshotsCard card={card} />;
    case "mcp_approval":
      return <McpApprovalCard card={card} ctx={ctx} />;
    case "standing_order":
      return <StandingOrderCard card={card} ctx={ctx} />;
  }
}

function Options({ card, ctx }: { card: Of<"options">; ctx: CardCtx }) {
  return (
    <section
      aria-label={card.question}
      className="flex flex-col gap-3 rounded-2xl border border-warm-line bg-warm p-4"
    >
      <span className="text-[15px] font-semibold">{card.question}</span>
      <div className="flex flex-wrap gap-2">
        {card.options.map((o) => (
          <button
            key={o.label}
            type="button"
            disabled={ctx.busy}
            onClick={() => ctx.onReply(o.reply)}
            className="flex min-h-11 flex-[1_1_180px] flex-col items-start justify-center gap-0.5 rounded-xl border border-line-2 bg-white px-4 py-2.5 text-left hover:border-teal disabled:opacity-50"
          >
            <span className="text-sm font-semibold">{o.label}</span>
            {o.detail && <span className="text-xs text-muted">{o.detail}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Live, firm quotes; choosing one tells the concierge which to hire. */

/** Where a reply's facts from the web came from: tap to check. */
function Sources({ card }: { card: Of<"sources"> }) {
  return (
    <section aria-label="Sources" className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-ink-3">Sources</span>
      <ol className="flex flex-wrap gap-2">
        {card.sources.map((s, i) => (
          <li key={s.url}>
            <a
              href={s.url}
              target="_blank"
              rel="noreferrer noopener"
              className="flex max-w-[260px] items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1 text-xs text-ink-2 hover:border-line-2"
            >
              <span className="font-mono text-muted">{i + 1}</span>
              <span className="truncate">{s.title}</span>
              <span className="flex-none text-muted">
                · {new URL(s.url).hostname.replace(/^www\./, "")}
              </span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}
