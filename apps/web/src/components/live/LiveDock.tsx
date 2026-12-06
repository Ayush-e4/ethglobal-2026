"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { LiveIcon } from "../icons";
import { LivePanel } from "./LivePanel";

const KEY = "shikigami.live-view";

/** Whether the live view is open: remembered in this browser, never required to work. */
export function useLivePanel() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      setOpen(localStorage.getItem(KEY) === "open");
    } catch {
      // private window: starts closed
    }
  }, []);
  const set = (v: boolean) => {
    setOpen(v);
    try {
      localStorage.setItem(KEY, v ? "open" : "closed");
    } catch {
      // not remembered, still works
    }
  };
  return [open, set] as const;
}

const WIDE = "(min-width: 1024px)";
const wide = (cb: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
export const useWide = () =>
  useSyncExternalStore(
    wide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );

/** The chat header's button that opens and closes the live view. */
export function LiveToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={open}
      aria-label="Live view"
      title="Live view"
      className={`press flex size-11 flex-none items-center justify-center rounded-full border ${
        open
          ? "border-teal bg-teal text-white"
          : "border-line text-ink-2 hover:border-teal hover:text-teal"
      }`}
    >
      <LiveIcon size={18} />
    </button>
  );
}

/**
 * The panel beside the conversation on a wide screen (it stays put while the chat scrolls), a
 * sheet over it on a phone. Only one is ever mounted, so there is one stream, not two.
 */
export function LiveDock({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const isWide = useWide();
  const sheet = !isWide;
  useEffect(() => {
    if (!sheet) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    document.body.style.overflow = "hidden"; // the page behind the sheet stays still
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = "";
    };
  }, [sheet, onClose]);

  if (!sheet)
    return (
      <aside className="sticky top-0 hidden h-dvh w-[400px] flex-none border-l border-line lg:block xl:w-[430px]">
        <LivePanel chatId={chatId} onClose={onClose} />
      </aside>
    );
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Live view">
      <button
        type="button"
        aria-label="Close the live view"
        onClick={onClose}
        className="fade-in absolute inset-0 bg-ink/40"
      />
      <div className="sheet-up absolute inset-x-0 bottom-0 top-[12%] overflow-hidden rounded-t-3xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl">
        <LivePanel chatId={chatId} onClose={onClose} />
      </div>
    </div>
  );
}
