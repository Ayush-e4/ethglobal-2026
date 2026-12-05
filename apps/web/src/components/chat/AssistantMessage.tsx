"use client";

import { memo } from "react";
import { FreshTurn } from "@/lib/native/motion";
import type { ChatItem } from "@/lib/thread";
import { useSmoothText } from "@/lib/useSmoothText";
import { type CardCtx, CardView } from "./Cards";
import { Markdown } from "./Markdown";
import { MemoryChip } from "./MemoryChip";
import { ReplyActions, StatusChip } from "./ReplyBits";
import { RunCard } from "./RunCard";
import { ThinkingLine } from "./ThinkingLine";

/** A card that arrives while you watch rises in, gently; history's cards are simply there. */
const ARRIVE =
  "transition-[opacity,translate] duration-300 ease-out starting:translate-y-1.5 starting:opacity-0 motion-reduce:transition-none";

/**
 * One reply, full width, flush with the page. While it's written: its thinking line, the text
 * gliding in behind a soft caret, cards as they come, and what it's doing now. Finished: a copy
 * button and its time. Failed: why, and "Try again".
 */
export const AssistantMessage = memo(function AssistantMessage({
  item,
  latest,
  busy,
  fresh,
  ctx,
  onReply,
  onRetry,
}: {
  item: ChatItem;
  latest: boolean; // the newest reply: its cards can be acted on, its actions always show
  busy: boolean;
  fresh: boolean; // arrived since the chat opened (not history)
  ctx: Pick<CardCtx, "chatId" | "isDemo" | "onApproval" | "onStanding">;
  onReply: (text: string) => void;
  onRetry: (key: string) => void;
}) {
  const streaming = !!item.streaming;
  const text = useSmoothText(item.text, streaming);
  const writing = streaming && !!item.text;
  const stoppedNote = item.stopped && !/\(stopped\)\s*$/i.test(item.text);
  return (
    <li className="group flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
      <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink-3">
        Shikigami
        {item.proactive && (
          <span className="rounded-full bg-saffron-soft px-2.5 py-0.5 text-xs font-medium text-saffron-ink">
            Followed up on its own
          </span>
        )}
      </span>
      {item.thinking?.trim() && (
        <ThinkingLine text={item.thinking} active={streaming && !item.text} ms={item.thinkingFor} />
      )}
      {text && <Markdown text={text} streaming={writing} />}
      {stoppedNote && <p className="-mt-2 text-sm text-muted">Stopped</p>}
      <FreshTurn.Provider value={fresh}>
        {item.cards
          .map((card, n) => ({ card, id: `${item.uid}-card${n}` })) // a turn's cards never reorder
          .map(({ card, id }) => (
            <div key={id} className={fresh ? ARRIVE : undefined}>
              <CardView card={card} ctx={{ ...ctx, onReply, busy, latest }} />
            </div>
          ))}
      </FreshTurn.Provider>
      {item.runs?.map((r) => (
        <RunCard key={r.id} run={r} />
      ))}
      {item.memories?.map((m) => (
        <MemoryChip key={`${m.id}-${m.op}`} event={m} />
      ))}
      {streaming && <LiveLine item={item} />}
      {item.pendingSave && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-saffron" />
          Still working. The reply appears here once it's saved.
        </p>
      )}
      {item.error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad"
        >
          <span>{item.error}</span>
          {item.retryable && item.key && (
            <button
              type="button"
              onClick={() => onRetry(item.key as string)}
              className="press flex min-h-10 items-center rounded-lg border border-line-2 bg-white px-3.5 font-semibold text-ink max-md:min-h-11"
            >
              Try again
            </button>
          )}
        </div>
      )}
      {!streaming && !item.error && item.text.trim() && (
        <ReplyActions text={item.text.trim()} at={item.at} always={latest} />
      )}
    </li>
  );
});

/** What it's doing right now: stopping, a status with its detail, or thinking before any words. */
function LiveLine({ item }: { item: ChatItem }) {
  if (item.stopping) return <StatusChip key="stopping" label="Stopping" />;
  if (item.status)
    return (
      <StatusChip
        key={`${item.status.label}|${item.status.detail ?? ""}`}
        label={item.status.label}
        detail={item.status.detail}
      />
    );
  if (item.text || item.thinking?.trim()) return null; // the caret, or the thinking line, says it
  return (
    <p className="flex items-center gap-2 text-sm text-muted">
      <span aria-hidden className="size-2 animate-pulse rounded-full bg-saffron" />
      Thinking
    </p>
  );
}
