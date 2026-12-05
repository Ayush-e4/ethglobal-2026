"use client";

import { type ChatItem, replyingNow } from "@/lib/thread";

const brief = (s: string, n = 160) => {
  const t = s.replace(/[*`#]/g, "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** In words, for a screen reader: what the reply is doing, then its opening once it's done. */
export function announce(items: ChatItem[]): string {
  const reply = replyingNow(items);
  if (reply) {
    if (reply.stopping) return "Stopping the reply.";
    if (reply.status)
      return `${reply.status.label}${reply.status.detail ? `: ${reply.status.detail}` : ""}.`;
    return reply.text ? "Shikigami is replying." : "Shikigami is thinking.";
  }
  const last = items.findLast((i) => i.role === "assistant");
  if (!last?.key) return ""; // history, not something that just happened
  if (last.error) return `The reply didn't come: ${last.error}`;
  if (last.pendingSave) return "Still working. The reply appears once it's saved.";
  const opening = brief(last.text);
  if (!opening) return "";
  return last.stopped ? `Reply stopped. ${opening}` : `Reply: ${opening}`;
}

/**
 * A polite live region: it says what's happening without reading out every streamed word (the
 * conversation itself isn't live, so screen readers aren't flooded while it streams).
 */
export function ThreadAnnouncer({ items }: { items: ChatItem[] }) {
  return (
    <p aria-live="polite" aria-atomic="true" className="sr-only">
      {announce(items)}
    </p>
  );
}
