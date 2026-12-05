"use client";

import type { McpApproval, StandingAnswer } from "@app/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Attachment } from "@/lib/files";
import type { Photo } from "@/lib/photos";
import { useSession } from "@/lib/session";
import type { CardAnswer } from "@/lib/thread-types";
import { NOT_HERE, useChatThread } from "@/lib/useChatThread";
import { useStickToBottom } from "@/lib/useStickToBottom";
import { LoadError, ToChat } from "../LoadError";
import { LiveDock, LiveToggle, useLivePanel } from "../live/LiveDock";
import { Skeleton } from "../Skeleton";
import { PENDING_KEY, readPending } from "./ChatHome";
import { Composer } from "./Composer";
import { Messages } from "./Messages";
import { JumpToLatest } from "./ReplyBits";
import { ThreadAnnouncer } from "./ThreadAnnouncer";

/** The first message from the home screen, saved there before it opened this chat. */
function takePending(chatId: string) {
  const raw = sessionStorage.getItem(PENDING_KEY(chatId));
  if (!raw) return null;
  sessionStorage.removeItem(PENDING_KEY(chatId));
  return readPending(raw);
}

export function ChatThread({ chatId }: { chatId: string }) {
  const { me, chats, refreshChats } = useSession();
  const t = useChatThread(chatId, { onTurnEnd: () => void refreshChats(), takePending });
  const [typing, setTyping] = useState(false); // something in the box: suggestions step aside
  const [liveOpen, setLiveOpen] = useLivePanel(); // the live view: escrow, signatures, payouts
  const main = useRef<HTMLElement>(null);
  const { away, toBottom } = useStickToBottom(main);
  const { send: sendNow, stop, canStop } = t;

  // Sending (a message, a suggestion, a card's choice) brings you to the bottom, to watch it go.
  const send = useCallback(
    (text: string, photos: Photo[] = [], files: Attachment[] = [], answer?: CardAnswer) => {
      sendNow(text, photos, files, answer);
      requestAnimationFrame(() => toBottom(true));
    },
    [sendNow, toBottom],
  );
  // A connected tool's Approve / Decline, a standing order's Start / Not now: a message with it.
  const ctx = useMemo(
    () => ({
      chatId,
      isDemo: me?.isDemo ?? false,
      onApproval: (text: string, a: McpApproval) => send(text, [], [], { mcpApproval: a }),
      onStanding: (text: string, a: StandingAnswer) => send(text, [], [], { standingOrder: a }),
    }),
    [chatId, me?.isDemo, send],
  );

  // Esc stops the reply from anywhere on the page (unless a dialog or the drawer has it).
  useEffect(() => {
    if (!canStop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("dialog[open], [role=dialog], [aria-modal=true]")) return;
      if (stop()) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canStop, stop]);

  if (t.loadError === NOT_HERE)
    return (
      <main className="px-4 pt-10">
        <LoadError
          title="This chat isn't here"
          error="It was removed, or it belongs to another account."
        >
          <ToChat label="Start a new chat" />
        </LoadError>
      </main>
    );
  if (t.loadError)
    return (
      <main className="px-4 pt-10">
        <LoadError title="Couldn't open this chat" error={t.loadError} onRetry={t.retryLoad}>
          <ToChat label="New chat" />
        </LoadError>
      </main>
    );

  const empty = t.chat && t.items.length === 0;
  return (
    <div className={liveOpen ? "lg:flex" : undefined}>
      <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col md:min-h-dvh lg:min-w-0 lg:flex-1">
        <header className="sticky top-14 z-20 flex items-center justify-between gap-3 border-b border-[#F1EEE8] bg-white/95 px-4 py-2.5 backdrop-blur sm:px-6 md:top-0 md:py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate text-base font-semibold">
              {chats.find((c) => c.id === chatId)?.title ?? t.chat?.title ?? "…"}
            </h1>
            <span className="flex-none rounded-full bg-side px-2.5 py-0.5 text-xs font-medium text-ink-3">
              Assistant
            </span>
          </div>
          <LiveToggle open={liveOpen} onToggle={() => setLiveOpen(!liveOpen)} />
        </header>
        <main
          ref={main}
          className="mx-auto flex w-full max-w-[800px] flex-1 flex-col gap-6 px-4 pt-6 pb-4 sm:gap-7 sm:px-6 sm:pt-8"
        >
          {empty && (
            <p className="m-auto max-w-[320px] text-center text-[15px] leading-relaxed text-muted">
              Nothing here yet. Ask anything below: I can answer, plan, or hire an agent from the
              market for you.
            </p>
          )}
          {t.chat ? (
            <Messages
              items={t.items}
              busy={t.busy}
              ctx={ctx}
              typing={typing}
              onReply={send}
              onCancel={t.cancel}
              onRetry={t.retry}
            />
          ) : (
            // The conversation's shape while it loads: a question, then a reply.
            <div role="status" aria-label="Loading the chat" className="flex flex-col gap-7">
              <Skeleton className="h-11 w-2/3 self-end rounded-[18px]" />
              <div className="flex flex-col gap-2">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-5/6" />
                <Skeleton className="h-3.5 w-2/3" />
              </div>
            </div>
          )}
        </main>
        <div className="sticky bottom-0 z-20 mx-auto w-full max-w-[800px] bg-gradient-to-t from-white from-60% to-white/0 px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5">
          <div className="relative">
            {away && <JumpToLatest onClick={() => toBottom(true)} />}
            {t.reconnecting && (
              <p
                role="status"
                className="mb-2 flex items-center justify-center gap-2 text-xs text-muted"
              >
                <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-saffron" />
                Reconnecting…
              </p>
            )}
            <Composer
              onSend={send}
              onStop={t.canStop || t.stopping ? stop : undefined}
              stopping={t.stopping}
              onTyping={setTyping}
              disabled={!t.chat}
              placeholder={
                t.busy ? "Send another, it waits its turn" : "Reply, or ask something else"
              }
            />
          </div>
        </div>
        <ThreadAnnouncer items={t.items} />
      </div>
      {liveOpen && <LiveDock chatId={chatId} onClose={() => setLiveOpen(false)} />}
    </div>
  );
}
