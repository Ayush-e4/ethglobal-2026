"use client";

import type { Card } from "@app/shared";
import { useRef } from "react";
import type { MemoryEvent, RunRef } from "@/lib/api";
import { FreshTurn, useNewIn } from "@/lib/native/motion";
import { FileIcon } from "../icons";
import type { CardCtx } from "./Cards";
import { CardView } from "./Cards";
import { Markdown } from "./Markdown";
import { MemoryChip } from "./MemoryChip";
import { RunCard } from "./RunCard";

export interface Turn {
  id: string;
  role: "user" | "assistant";
  text: string;
  cards: Card[];
  status?: string; // what the assistant is doing right now, while streaming
  streaming?: boolean;
  memories?: MemoryEvent[]; // notes saved or forgotten in this reply
  runs?: RunRef[]; // background tasks this reply started
  files?: string[]; // names of files sent with a user message
  proactive?: boolean; // the assistant wrote first (a reminder, a follow-up, a finished task)
  error?: string;
  retry?: () => void; // the reply failed: send the same message again
}

export function Messages({
  turns,
  onReply,
  busy,
  ctx,
}: {
  turns: Turn[];
  onReply: (t: string) => void;
  busy: boolean;
  ctx: Pick<CardCtx, "chatId" | "isDemo">;
}) {
  // Only the latest reply's cards can be acted on; older ones are history.
  const latest = turns.findLast((t) => t.role === "assistant")?.id;
  const list = useRef<HTMLOListElement>(null);
  useNewIn(list, turns.length);
  // The turns already here when the chat opened: their cards appear still (no replayed motion).
  const history = useRef<Set<string>>(new Set(turns.map((t) => t.id)));
  return (
    <ol ref={list} aria-label="Conversation" className="flex flex-col gap-7">
      {turns.map((t) =>
        t.role === "user" ? (
          <li
            key={t.id}
            className="flex max-w-[85%] flex-col gap-2 self-end rounded-[18px_18px_4px_18px] bg-bubble px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] sm:max-w-[78%]"
          >
            {t.cards.map((c) =>
              c.type === "photos" ? (
                <span key="photos" className="flex flex-wrap gap-2">
                  {c.thumbs.map((src, i) => (
                    // biome-ignore lint/performance/noImgElement: a small stored thumbnail
                    <img
                      key={src.slice(-24)}
                      src={src}
                      alt={`Attachment ${i + 1}`}
                      className="max-h-40 rounded-xl border border-line bg-white object-cover"
                    />
                  ))}
                </span>
              ) : null,
            )}
            {t.files?.map((name) => (
              <span
                key={name}
                className="flex min-w-0 items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-sm"
              >
                <FileIcon size={16} className="flex-none text-ink-3" />
                <span className="truncate">{name}</span>
              </span>
            ))}
            {t.text && <span>{t.text}</span>}
          </li>
        ) : (
          // Replies run the full width, flush with the page (no avatar beside them).
          <li key={t.id} className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
            <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink-3">
              Shikigami
              {t.proactive && (
                <span className="rounded-full bg-saffron-soft px-2.5 py-0.5 text-xs font-medium text-saffron-ink">
                  Followed up on its own
                </span>
              )}
            </span>
            {t.text &&
              (t.streaming ? (
                <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{t.text}</p>
              ) : (
                <Markdown text={t.text} />
              ))}
            <FreshTurn.Provider value={!history.current.has(t.id)}>
              {t.cards
                .map((card, n) => ({ card, id: `${t.id}-card${n}` })) // a turn's cards never reorder
                .map(({ card, id }) => (
                  <CardView
                    key={id}
                    card={card}
                    ctx={{ ...ctx, onReply, busy: busy || t.id !== latest }}
                  />
                ))}
            </FreshTurn.Provider>
            {t.runs?.map((r) => (
              <RunCard key={r.id} run={r} />
            ))}
            {t.memories?.map((m) => (
              <MemoryChip key={`${m.id}-${m.op}`} event={m} />
            ))}
            {t.streaming && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted">
                <span aria-hidden className="size-2 animate-pulse rounded-full bg-saffron" />
                {t.status ?? (t.text ? "Writing" : "Thinking")}
              </p>
            )}
            {t.error && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad"
              >
                <span>{t.error}</span>
                {t.retry && (
                  <button
                    type="button"
                    onClick={t.retry}
                    disabled={busy}
                    className="press flex min-h-10 items-center rounded-lg border border-line-2 bg-white px-3.5 font-semibold text-ink disabled:opacity-60 max-md:min-h-11"
                  >
                    Try again
                  </button>
                )}
              </div>
            )}
          </li>
        ),
      )}
    </ol>
  );
}
