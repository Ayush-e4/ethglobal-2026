"use client";

import { type RefObject, useEffect } from "react";
import type { TurnRunner } from "./turn-runner";
import { listTurns, type TurnInfo } from "./turns";

interface Live {
  busyNow: () => boolean;
  load: (force?: boolean) => Promise<{ messages: { id: string }[] } | null>;
  adopt: (turns: TurnInfo[], known: Set<string>) => void;
  knownIds: () => Set<string>;
}

/**
 * While the chat is open and idle, look for new messages every few seconds (agents finish later
 * and post here) and for turns started elsewhere (Telegram, another tab). Back on the tab, after
 * the phone was locked, or online again: reconnect every followed turn from where it was, and
 * pick up any turn that started meanwhile.
 */
export function usePollAndResume(
  chatId: string,
  runner: RefObject<TurnRunner | null>,
  live: RefObject<Live>,
) {
  useEffect(() => {
    const busy = { current: () => live.current.busyNow() };
    const look = async () => {
      const r = runner.current;
      if (!r || document.hidden) return;
      if (!busy.current()) {
        const got = await live.current.load(false);
        if (!got || r.mode !== "turns") return;
        const turns = await listTurns(chatId).catch(() => null);
        if (turns) live.current.adopt(turns, new Set(got.messages.map((m) => m.id)));
      } else if (r.mode === "turns") {
        const turns = await listTurns(chatId).catch(() => null);
        if (turns) live.current.adopt(turns, live.current.knownIds());
      }
    };
    const idle = setInterval(() => !busy.current() && look(), 6000);
    let hiddenAt = 0;
    const onVisible = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (Date.now() - hiddenAt > 1500) runner.current?.kickAll();
      void look();
    };
    const onOnline = () => runner.current?.kickAll();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible); // back from the page cache
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(idle);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [chatId, runner, live]);
}
