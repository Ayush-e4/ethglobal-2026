"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api, type ChatSummary } from "@/lib/api";
import type { Attachment } from "@/lib/files";
import { useEnter } from "@/lib/native/motion";
import type { Photo } from "@/lib/photos";
import { realName, useSession } from "@/lib/session";
import { INTRO, isFirstRun } from "@/lib/starters";
import { ChatIcon, CheckIcon, EyeIcon, FileIcon, ImageIcon, TasksIcon } from "../icons";
import { InstallCard } from "../shell/Pwa";
import { Composer } from "./Composer";
import { FirstRun } from "./FirstRun";
import { GettingStarted } from "./GettingStarted";

/** The first message is handed to the chat page this way, so it sends once the page is open. */
export const PENDING_KEY = (chatId: string) => `pending:${chatId}`;

/** The first message, carried to the new chat's page (photos too, when they fit). */
export function savePending(chatId: string, text: string, photos: Photo[], files: Attachment[]) {
  try {
    sessionStorage.setItem(PENDING_KEY(chatId), JSON.stringify({ text, photos, files }));
  } catch {
    sessionStorage.setItem(PENDING_KEY(chatId), JSON.stringify({ text, photos: [], files: [] }));
  }
}
export function readPending(raw: string): { text: string; photos: Photo[]; files: Attachment[] } {
  try {
    const p = JSON.parse(raw) as { text?: unknown; photos?: unknown; files?: unknown };
    if (typeof p.text === "string")
      return {
        text: p.text,
        photos: Array.isArray(p.photos) ? (p.photos as Photo[]) : [],
        files: Array.isArray(p.files) ? (p.files as Attachment[]) : [],
      };
  } catch {}
  return { text: raw, photos: [], files: [] };
}

const SUGGESTIONS = [
  {
    title: "Help me write a message that's hard to word",
    hint: "Say what it's about, and I'll draft it",
    tone: "bg-lavender text-lavender-ink",
    Icon: ChatIcon,
  },
  {
    title: "Plan my week: here's what's on my plate",
    hint: "Tell me the list, I'll make it a plan",
    tone: "bg-butter text-butter-ink",
    Icon: TasksIcon,
  },
  {
    title: "What can I do with a photo I send you?",
    hint: "A label, a screenshot, a whiteboard",
    tone: "bg-mint text-mint-ink",
    Icon: ImageIcon,
  },
  {
    title: "Summarise a document for me",
    hint: "Attach a PDF or a text file",
    tone: "bg-sky text-sky-ink",
    Icon: FileIcon,
  },
  {
    title: "Keep an eye on a web page and tell me when it changes",
    hint: "I check in the background and follow up",
    tone: "bg-lavender text-lavender-ink",
    Icon: EyeIcon,
  },
  {
    title: "Remind me about something tomorrow",
    hint: "A time, a note, and it's done",
    tone: "bg-peach text-peach-ink",
    Icon: CheckIcon,
  },
];

export function ChatHome() {
  const router = useRouter();
  const { me, chats, refreshChats } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  useEnter(grid, [], { once: "chat-home" });

  const start = async (text: string, photos: Photo[] = [], files: Attachment[] = []) => {
    setBusy(true);
    setError(null);
    try {
      const chat = await api<ChatSummary>("/chats", {
        method: "POST",
        body: { title: (text || files[0]?.file.name || "A photo").slice(0, 60) },
      });
      savePending(chat.id, text, photos, files);
      await refreshChats();
      router.push(`/chat/${chat.id}`, { transitionTypes: ["nav-forward"] });
    } catch {
      setError("Couldn't start a chat. Is the API running?");
      setBusy(false);
    }
  };

  const real = realName(me?.displayName);
  const name = real ? `, ${real}` : "";
  return (
    <main className="mx-auto flex w-full max-w-[780px] flex-col gap-6 px-4 pt-8 pb-10 sm:gap-9 sm:px-6 sm:pt-16 sm:pb-14">
      <div className="flex flex-col gap-2.5 text-center">
        <h1 className="text-[32px] leading-[1.05] font-extrabold sm:text-[52px]">
          What can I help with{name}?
        </h1>
        <p className="mx-auto max-w-[580px] text-base leading-relaxed text-ink-3 sm:text-lg">
          {isFirstRun(me, chats.length)
            ? INTRO
            : "Ask me anything, send a photo or a document, or give me a job to keep working on. I remember what you tell me (you control it in Settings), and when a job needs a specialist I hire an agent from the open market."}
        </p>
      </div>
      <Composer onSend={start} disabled={busy} placeholder="Ask anything" />
      <FirstRun onPick={(t) => start(t)} busy={busy} />
      <GettingStarted />
      <InstallCard />
      {error && (
        <p role="alert" className="text-center text-sm text-bad">
          {error}
        </p>
      )}
      <div
        ref={grid}
        className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-3"
      >
        {SUGGESTIONS.map((s) => (
          <button
            data-enter
            key={s.title}
            type="button"
            disabled={busy}
            onClick={() => start(s.title)}
            className="flex items-center gap-3.5 rounded-[22px] border-2 border-transparent bg-side p-4 text-left hover:border-ink disabled:opacity-60"
          >
            <span
              aria-hidden
              className={`flex size-11 flex-none items-center justify-center rounded-[14px] ${s.tone}`}
            >
              <s.Icon size={19} />
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-[15px] leading-snug font-semibold">{s.title}</span>
              <span className="text-[13px] text-ink-3">{s.hint}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="text-center text-xs text-muted">
        Shikigami can make mistakes. Check important things before you rely on them.
      </p>
    </main>
  );
}
