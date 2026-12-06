"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, type ChatSummary } from "@/lib/api";
import type { Attachment } from "@/lib/files";
import type { Photo } from "@/lib/photos";
import { realName, useSession } from "@/lib/session";
import { INTRO, isFirstRun } from "@/lib/starters";
import { InstallCard } from "../shell/Pwa";
import { Composer } from "./Composer";
import { Starters } from "./FirstRun";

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

export function ChatHome() {
  const router = useRouter();
  const { me, chats, refreshChats } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      <Starters onPick={(t) => start(t)} busy={busy} />
      <InstallCard />
      {error && (
        <p role="alert" className="text-center text-sm text-bad">
          {error}
        </p>
      )}
      <p className="text-center text-xs text-muted">
        Shikigami can make mistakes. Check important things before you rely on them.
      </p>
    </main>
  );
}
