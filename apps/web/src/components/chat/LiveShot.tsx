"use client";

import { useEffect, useState } from "react";
import {
  altOf,
  LIVE_EVERY_MS,
  LIVE_START,
  liveHeard,
  liveLoaded,
  liveTick,
  type ShotItem,
} from "@/lib/shots";
import { ShotLightbox } from "./ShotLightbox";

/** Loads a picture into the browser's cache; true once it's there. */
const preload = (url: string) =>
  new Promise<boolean>((done) => {
    const img = new Image();
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = url;
  });

/**
 * A browsing agent at work, from its hire card: the newest screenshot it took, changing every few
 * seconds while the chat is open and visible. One request per tick (3 s): the newest step, or its
 * picture. It stops when the job is done, and shows nothing for an agent that doesn't browse.
 */
export function LiveShot({
  chatId,
  hireId,
  agentName,
}: {
  chatId: string;
  hireId: string;
  agentName: string;
}) {
  const [shown, setShown] = useState<ShotItem | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = LIVE_START;
    let stop = false;
    let busy = false;
    const tick = async () => {
      if (stop || busy || document.hidden) return;
      const what = liveTick(live);
      if (what === "stop") return clearInterval(timer);
      busy = true;
      try {
        if (what === "load" && live.next) {
          live = liveLoaded(live, await preload(live.next.url));
          if (!stop) setShown(live.shown);
          return;
        }
        const res = await fetch(`/api/chats/${chatId}/hires/${hireId}/shots`, {
          credentials: "same-origin",
        }).catch(() => null);
        const missing = res?.status === 404 || res?.status === 401;
        live = liveHeard(live, missing ? "missing" : res?.ok ? await res.json() : null);
      } catch {
        // a blip: the next tick tries again
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void tick(), LIVE_EVERY_MS);
    void tick();
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [chatId, hireId]);

  if (!shown) return null;
  return (
    <figure className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open: ${altOf(shown, agentName)}`}
        className="press relative block aspect-[4/3] w-full max-w-[320px] overflow-hidden rounded-[18px] border-2 border-white bg-white"
      >
        {/* biome-ignore lint/performance/noImgElement: an owner-only screenshot from our own API */}
        <img
          src={shown.url}
          alt={altOf(shown, agentName)}
          className="size-full object-cover object-top"
        />
        <span className="absolute top-2 left-2 flex items-center gap-1.5 rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-bold text-white">
          <span
            aria-hidden
            className="size-1.5 rounded-full bg-saffron animate-pulse motion-reduce:animate-none"
          />
          Live
        </span>
      </button>
      <figcaption className="line-clamp-2 max-w-[320px] px-1 text-xs text-ink-3">
        Now: {shown.caption || `step ${shown.n}`}
      </figcaption>
      {open && (
        <ShotLightbox
          items={[shown]}
          index={0}
          agentName={agentName}
          onIndex={() => {}}
          onClose={() => setOpen(false)}
        />
      )}
    </figure>
  );
}
