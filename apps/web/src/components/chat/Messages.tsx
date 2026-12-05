"use client";

import { useRef } from "react";
import { useNewIn } from "@/lib/native/motion";
import type { ChatItem } from "@/lib/thread";
import { AssistantMessage } from "./AssistantMessage";
import type { CardCtx } from "./Cards";
import { Suggestions } from "./ReplyBits";
import { UserMessage } from "./UserMessage";

/**
 * The conversation: messages and replies in order, then the latest reply's suggested follow-ups
 * (hidden once you start typing or send). Each message only re-renders when it changes, so a
 * streaming reply never re-draws the rest.
 */
export function Messages({
  items,
  busy,
  ctx,
  typing,
  onReply,
  onCancel,
  onRetry,
}: {
  items: ChatItem[];
  busy: boolean;
  ctx: Pick<CardCtx, "chatId" | "isDemo" | "onApproval" | "onStanding">;
  typing: boolean;
  onReply: (text: string) => void;
  onCancel: (key: string) => void;
  onRetry: (key: string) => void;
}) {
  // Only the latest reply's cards can be acted on; older ones are history.
  const latest = items.findLast((i) => i.role === "assistant")?.uid;
  const list = useRef<HTMLOListElement>(null);
  useNewIn(list, items.length);
  // The messages already here when the chat opened: their cards appear still (no replayed motion).
  const history = useRef<Set<string>>(new Set(items.map((i) => i.uid)));
  const answered = new Set(items.filter((i) => i.role === "assistant").map((i) => i.key));
  const last = items[items.length - 1];
  const suggestions =
    !typing && last?.role === "assistant" && !last.streaming && !last.error ? last.suggestions : [];
  return (
    <>
      <ol ref={list} aria-label="Conversation" className="flex flex-col gap-7">
        {items.map((i) =>
          i.role === "user" ? (
            <UserMessage
              key={i.uid}
              item={i}
              unanswered={i.send?.state === "stopped" && !answered.has(i.key)}
              onCancel={onCancel}
            />
          ) : (
            <AssistantMessage
              key={i.uid}
              item={i}
              latest={i.uid === latest}
              busy={busy || i.uid !== latest}
              fresh={!history.current.has(i.uid)}
              ctx={ctx}
              onReply={onReply}
              onRetry={onRetry}
            />
          ),
        )}
      </ol>
      {suggestions?.length ? (
        <Suggestions key={last.uid} items={suggestions} onPick={onReply} />
      ) : null}
    </>
  );
}
