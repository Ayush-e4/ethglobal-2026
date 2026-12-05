"use client";

import type { LiveEvent, LiveMarket } from "@app/shared";
import { useEffect, useRef, useState } from "react";

export type { LiveActor, LiveEvent, LiveMarket, LiveProof, LiveRecord } from "@app/shared";

/** What the stream says: everything so far, then each event that appears or changes. */
export type LiveMessage =
  | { type: "snapshot"; events: LiveEvent[] }
  | { type: "event"; event: LiveEvent };

export function parseLive(data: string): LiveMessage | null {
  try {
    const m = JSON.parse(data) as Partial<LiveMessage>;
    if (m.type === "snapshot" && Array.isArray(m.events)) return m as LiveMessage;
    if (m.type === "event" && m.event?.id) return m as LiveMessage;
  } catch {
    // not ours (a ping): ignore
  }
  return null;
}

/**
 * Folds one message into the list. A snapshot replaces everything (a reconnect sends one again).
 * An event with an id we have replaces it, so a step "to come" becomes the real thing in place;
 * if its time moved it goes where it now belongs, otherwise it keeps its seat.
 */
export function applyLive(list: LiveEvent[], msg: LiveMessage): LiveEvent[] {
  if (msg.type === "snapshot") return msg.events;
  const e = msg.event;
  const at = list.findIndex((x) => x.id === e.id);
  if (at >= 0 && list[at]?.at === e.at) return list.map((x, i) => (i === at ? e : x));
  const rest = list.filter((x) => x.id !== e.id);
  const t = Date.parse(e.at);
  let into = rest.length;
  while (into > 0 && Date.parse(rest[into - 1]?.at ?? "") > t) into--;
  return [...rest.slice(0, into), e, ...rest.slice(into)];
}

/** Top-level events, and what hangs under each (an agent's sub-hires under the hire that caused them). */
export function nest(list: LiveEvent[]) {
  const ids = new Set(list.map((e) => e.id));
  const kids = new Map<string, LiveEvent[]>();
  const top: LiveEvent[] = [];
  for (const e of list) {
    if (e.parent && ids.has(e.parent)) kids.set(e.parent, [...(kids.get(e.parent) ?? []), e]);
    else top.push(e);
  }
  return { top, kids };
}

/** How many proofs (links anyone can open) the story has so far. */
export const proofCount = (list: LiveEvent[]) =>
  list.reduce((n, e) => n + e.proofs.filter((p) => p.kind !== "mirror").length, 0);

export type LiveStatus = "connecting" | "live" | "offline";

/** A chat's events, live (GET /chats/:id/live). The browser reconnects by itself and gets a fresh snapshot. */
export function useLiveEvents(chatId: string, enabled: boolean) {
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [fresh, setFresh] = useState(false); // false until the first snapshot has come
  useEffect(() => {
    if (!enabled) return;
    setStatus("connecting");
    setFresh(false);
    const source = new EventSource(`/api/chats/${chatId}/live`, { withCredentials: true });
    source.onopen = () => setStatus("live");
    source.onmessage = (m) => {
      const msg = parseLive(m.data);
      if (!msg) return;
      setStatus("live");
      setEvents((list) => applyLive(list, msg));
      if (msg.type === "snapshot") setFresh(true);
    };
    source.onerror = () =>
      setStatus(source.readyState === EventSource.CLOSED ? "offline" : "connecting");
    return () => source.close();
  }, [chatId, enabled]);
  return { events, status, fresh };
}

/** A clock that ticks, for countdowns: re-renders every `ms` while `on`. */
export function useNow(on: boolean, ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [on, ms]);
  return now;
}

/** The market's public ticker (GET /live), polled while the page is visible. */
export function useMarketLive(everyMs = 3000) {
  const [market, setMarket] = useState<LiveMarket | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const load = () =>
      fetch("/api/live", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<LiveMarket>) : Promise.reject(new Error("no"))))
        .then((m) => {
          if (!alive.current) return;
          setMarket(m);
          setFailed(false);
        })
        .catch(() => alive.current && setFailed(true));
    void load();
    const t = setInterval(() => !document.hidden && void load(), everyMs);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [everyMs]);
  return { market, failed };
}

/** "14:02:11". */
export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** "5 s ago", "3 min ago", "2 h ago". */
export function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** 83 → "1:23". */
export const countdown = (secs: number) =>
  `${Math.floor(secs / 60)}:${String(Math.max(0, secs % 60)).padStart(2, "0")}`;

/** Two letters for an avatar: "StayWise" → "SW", "Bank Check" → "BC". */
export function initials(name: string) {
  const words = name.split(/[\s_-]+/).filter(Boolean);
  const caps = name.match(/[A-Z]/g);
  if (words.length > 1) return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  if (caps && caps.length > 1) return `${caps[0]}${caps[1]}`;
  return name.slice(0, 2).toUpperCase();
}
