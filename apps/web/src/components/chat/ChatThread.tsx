"use client";

import type { Card } from "@app/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, type ChatMessage, type ChatSummary } from "@/lib/api";
import { friendly } from "@/lib/errors";
import type { Attachment } from "@/lib/files";
import type { Photo } from "@/lib/photos";
import { useSession } from "@/lib/session";
import { sendMessage } from "@/lib/stream";
import { LoadError, ToChat } from "../LoadError";
import { LiveDock, LiveToggle, useLivePanel } from "../live/LiveDock";
import { Skeleton } from "../Skeleton";
import { PENDING_KEY, readPending } from "./ChatHome";
import { Composer } from "./Composer";
import { Messages, type Turn } from "./Messages";

const NOT_HERE = "not here"; // the chat was removed, or isn't this account's

const fromSaved = (m: ChatMessage): Turn => ({
  id: m.id,
  role: m.role,
  text: m.text,
  cards: m.cards,
  proactive: m.proactive,
  runs: m.runs,
});

export function ChatThread({ chatId }: { chatId: string }) {
  const { me, chats, refreshChats } = useSession();
  const [chat, setChat] = useState<ChatSummary | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [liveOpen, setLiveOpen] = useLivePanel(); // the live view: escrow, signatures, payouts
  const bottom = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const saved = useRef(0); // messages the server has, for recovering a dropped reply

  /**
   * If the stream drops, the server still finishes the turn and saves it (an agent may already
   * have been paid), so fetch the saved conversation until the reply shows up.
   */
  const recover = useCallback(
    async (count: number) => {
      for (const wait of [5_000, 15_000, 30_000, 60_000]) {
        await new Promise((r) => setTimeout(r, wait));
        const { messages } = await api<{ messages: ChatMessage[] }>(`/chats/${chatId}`).catch(
          () => ({ messages: [] as ChatMessage[] }),
        );
        if (messages.length >= count) {
          setTurns(messages.map(fromSaved));
          saved.current = messages.length;
          return;
        }
      }
    },
    [chatId],
  );

  const send = useCallback(
    async (text: string, photos: Photo[] = [], files: Attachment[] = []) => {
      setBusy(true);
      const draftId = `draft-${Date.now()}`;
      const shown: Card[] = photos.length
        ? [{ type: "photos", thumbs: photos.map((p) => p.thumb) }]
        : [];
      const userId = `user-${Date.now()}`;
      setTurns((t) => [
        ...t,
        { id: userId, role: "user", text, cards: shown, files: files.map((f) => f.file.name) },
        { id: draftId, role: "assistant", text: "", cards: [], streaming: true },
      ]);
      const patch = (fn: (d: Turn) => Turn) =>
        setTurns((t) => t.map((x) => (x.id === draftId ? fn(x) : x)));
      // "Try again": the failed message and its reply go, and the same words (and photos) go again.
      const again = () => {
        setTurns((t) => t.filter((x) => x.id !== userId && x.id !== draftId));
        void resend.current(text, photos, files);
      };
      abort.current = new AbortController();
      let finished = false;
      try {
        for await (const { event: e } of sendMessage(
          chatId,
          { text, photos, files: files.map((f) => f.file), clientId: crypto.randomUUID() },
          abort.current.signal,
        )) {
          if (e.type === "text")
            patch((d) => ({ ...d, text: d.text + e.delta, status: undefined }));
          else if (e.type === "status") patch((d) => ({ ...d, status: e.label }));
          else if (e.type === "card") patch((d) => ({ ...d, cards: [...d.cards, e.card] }));
          else if (e.type === "memory")
            patch((d) => ({ ...d, memories: [...(d.memories ?? []), e] }));
          else if (e.type === "run")
            patch((d) => ({
              ...d,
              runs: [...(d.runs ?? []).filter((r) => r.id !== e.id), e],
            }));
          else if (e.type === "done") {
            finished = true;
            saved.current += 2;
            patch((d) => ({ ...d, id: e.messageId, text: d.text.trim(), streaming: false }));
          } else if (e.type === "error") {
            finished = true;
            saved.current += 2; // the server kept our message, and an apology
            patch((d) => ({
              ...d,
              streaming: false,
              status: undefined,
              error: e.message,
              retry: again,
            }));
          }
        }
      } catch (err) {
        // Never sent (offline, signed out, refused): say why, and offer it again. Anything else is
        // a stream that dropped part-way: the reply is still being saved on the server (below).
        if (err instanceof ApiError) {
          finished = true;
          patch((d) => ({
            ...d,
            streaming: false,
            status: undefined,
            error: err.message,
            retry: err.status === 401 ? undefined : again,
          }));
        }
      } finally {
        if (!finished && !abort.current?.signal.aborted) {
          patch((d) => ({
            ...d,
            status: "Still working. The reply appears here once it's saved.",
          }));
          void recover(saved.current + 2); // our message and the reply
        } else {
          patch((d) => ({ ...d, streaming: false }));
        }
        setBusy(false);
        void refreshChats(); // the first message names the chat
      }
    },
    [chatId, refreshChats, recover],
  );
  const resend = useRef(send);
  resend.current = send;

  useEffect(() => {
    void attempt; // "Try again" loads it afresh
    let live = true;
    api<ChatSummary & { messages: ChatMessage[] }>(`/chats/${chatId}`)
      .then(({ messages, ...chat }) => {
        if (!live) return;
        setChat(chat);
        setTurns(messages.map(fromSaved));
        saved.current = messages.length;
        const pending = sessionStorage.getItem(PENDING_KEY(chatId));
        if (pending) {
          sessionStorage.removeItem(PENDING_KEY(chatId));
          const p = readPending(pending);
          void resend.current(p.text, p.photos, p.files);
        }
      })
      .catch((err) => {
        if (!live) return;
        const gone = err instanceof ApiError && (err.status === 404 || err.status === 403);
        setLoadError(gone ? NOT_HERE : friendly(err, "Couldn't open this chat."));
      });
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, [chatId, attempt]); // `send` is read through a ref: its identity must never reload the chat

  // Agents finish later (a delivery, a fare drop, a payment to review) and the server posts it
  // here: look for new messages every few seconds while this chat is open and idle.
  const busyNow = useRef(false);
  busyNow.current = busy;
  useEffect(() => {
    const t = setInterval(async () => {
      if (busyNow.current || document.hidden) return;
      const got = await api<{ messages: ChatMessage[] }>(`/chats/${chatId}`).catch(() => null);
      if (!got || busyNow.current || got.messages.length <= saved.current) return;
      setTurns(got.messages.map(fromSaved));
      saved.current = got.messages.length;
    }, 6000);
    return () => clearInterval(t);
  }, [chatId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll down whenever the conversation changes
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [turns]);

  if (loadError === NOT_HERE)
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
  if (loadError)
    return (
      <main className="px-4 pt-10">
        <LoadError
          title="Couldn't open this chat"
          error={loadError}
          onRetry={() => {
            setLoadError(null);
            setAttempt((a) => a + 1);
          }}
        >
          <ToChat label="New chat" />
        </LoadError>
      </main>
    );

  return (
    <div className={liveOpen ? "lg:flex" : undefined}>
      <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col md:min-h-dvh lg:min-w-0 lg:flex-1">
        <header className="sticky top-14 z-20 flex items-center justify-between gap-3 border-b border-[#F1EEE8] bg-white/95 px-4 py-2.5 backdrop-blur sm:px-6 md:top-0 md:py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate text-base font-semibold">
              {chats.find((c) => c.id === chatId)?.title ?? chat?.title ?? "…"}
            </h1>
            <span className="flex-none rounded-full bg-side px-2.5 py-0.5 text-xs font-medium text-ink-3">
              Assistant
            </span>
          </div>
          <LiveToggle open={liveOpen} onToggle={() => setLiveOpen(!liveOpen)} />
        </header>
        <main className="mx-auto flex w-full max-w-[800px] flex-1 flex-col gap-6 px-4 pt-6 pb-4 sm:gap-7 sm:px-6 sm:pt-8">
          {chat ? (
            <Messages
              turns={turns}
              onReply={send}
              busy={busy}
              ctx={{ chatId, isDemo: me?.isDemo ?? false }}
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
          <Composer onSend={send} disabled={busy} placeholder="Reply, or ask something else" />
        </div>
        {/* After the message box, so scrolling here shows the newest reply above it. */}
        <div ref={bottom} />
      </div>
      {liveOpen && <LiveDock chatId={chatId} onClose={() => setLiveOpen(false)} />}
    </div>
  );
}
