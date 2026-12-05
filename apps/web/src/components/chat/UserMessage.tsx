"use client";

import { memo } from "react";
import type { ChatItem } from "@/lib/thread";
import { CloseIcon, FileIcon } from "../icons";
import { shortTime } from "./ReplyBits";

/**
 * A message the person sent: its photos, files and words in a bubble. While it waits for its
 * turn it says so ("Queued · sends after this reply"), with a small way to cancel it; one
 * cancelled before its turn stays, marked as not answered. On a mouse, hovering shows the time.
 */
export const UserMessage = memo(function UserMessage({
  item,
  unanswered,
  onCancel,
}: {
  item: ChatItem;
  unanswered: boolean;
  onCancel: (key: string) => void;
}) {
  const send = item.send;
  const waiting = send?.state === "queued" || send?.state === "held";
  return (
    <li className="group relative flex max-w-[85%] flex-col items-end gap-1 self-end sm:max-w-[78%]">
      <div
        className={`flex flex-col gap-2 rounded-[18px_18px_4px_18px] bg-bubble px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap transition-opacity duration-300 [overflow-wrap:anywhere] ${waiting || unanswered ? "opacity-65" : ""}`}
      >
        {item.cards.map((c) =>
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
        {item.files?.map((name) => (
          <span
            key={name}
            className="flex min-w-0 items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-sm"
          >
            <FileIcon size={16} className="flex-none text-ink-3" />
            <span className="truncate">{name}</span>
          </span>
        ))}
        {item.text && <span>{item.text}</span>}
      </div>
      {waiting && item.key && (
        <span className="-mr-2 flex items-center text-xs text-muted transition-opacity duration-300 starting:opacity-0">
          <span role="status">
            {send?.cancelling
              ? "Cancelling…"
              : send?.position && send.position > 1
                ? `Queued · sends after ${send.position} replies`
                : "Queued · sends after this reply"}
          </span>
          {!send?.cancelling && (
            <button
              type="button"
              aria-label="Cancel this message"
              title="Cancel"
              onClick={() => onCancel(item.key as string)}
              className="press -my-2 flex size-9 items-center justify-center rounded-full hover:bg-side hover:text-ink-2 max-md:size-11"
            >
              <CloseIcon size={13} />
            </button>
          )}
        </span>
      )}
      {unanswered && <span className="text-xs text-muted">Cancelled · not answered</span>}
      {item.at && (
        <time
          dateTime={item.at}
          className="pointer-events-none absolute top-3 right-full mr-2.5 text-xs whitespace-nowrap text-muted opacity-0 transition-opacity duration-200 group-hover:opacity-100 max-md:hidden"
        >
          {shortTime(item.at)}
        </time>
      )}
    </li>
  );
});
