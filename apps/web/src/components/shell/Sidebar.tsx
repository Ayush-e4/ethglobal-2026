"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { realName, useSession } from "@/lib/session";
import { BrandMark } from "../bazaar/Avatar";
import {
  ChatIcon,
  CloseIcon,
  ExitIcon,
  MarketIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  TasksIcon,
  WalletIcon,
} from "../icons";
import { MarketDot } from "./MarketDot";
import { InstallApp } from "./Pwa";

const MAIN = [
  { href: "/chat", label: "Chat", Icon: ChatIcon },
  { href: "/jobs", label: "Jobs", Icon: TasksIcon },
  { href: "/agents", label: "Market", Icon: MarketIcon },
  { href: "/wallet", label: "Wallet", Icon: WalletIcon },
];
const navItem = "flex min-h-11 items-center gap-3 rounded-[14px] px-3.5 text-[15px] font-semibold";

/**
 * Desktop: beside the page, full height, still while the page scrolls (only the recent chats
 * scroll inside it). Phones: a drawer that slides in from the left; any link closes it, and the
 * new screen takes the drawer's place in history (back doesn't reopen it).
 */
export function Sidebar({
  open = false,
  onClose,
  onNavigate,
}: {
  open?: boolean;
  onClose?: () => void;
  onNavigate?: () => void;
}) {
  const go = onNavigate ?? onClose;
  const pathname = usePathname();
  const { me, chats, signOut } = useSession();
  const [query, setQuery] = useState("");
  const shown = query
    ? chats.filter((c) => c.title.toLowerCase().includes(query.toLowerCase()))
    : chats;
  // The drawer opened: focus moves into it (a screen reader starts there, not behind the scrim).
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) aside.current?.querySelector<HTMLElement>("a, button")?.focus();
  }, [open]);

  return (
    <aside
      ref={aside}
      aria-label="Sidebar"
      data-open={open}
      className="fixed inset-y-0 left-0 z-50 flex w-[288px] max-w-[85vw] -translate-x-full flex-col gap-4 overflow-y-auto bg-side px-4 pt-[18px] pb-[max(14px,env(safe-area-inset-bottom))] transition-[transform,visibility] duration-200 max-md:invisible data-[open=true]:translate-x-0 max-md:data-[open=true]:visible md:sticky md:top-0 md:z-auto md:h-dvh md:w-[272px] md:max-w-none md:flex-none md:translate-x-0 md:transition-none"
    >
      <div className="flex items-center justify-between">
        <Link
          href="/chat"
          onClick={go}
          replace={open}
          className="font-display flex min-h-11 items-center gap-2.5 rounded-[14px] px-1 text-xl font-extrabold"
        >
          <BrandMark size={32} />
          Shikigami
        </Link>
        <button
          type="button"
          aria-label="Close the menu"
          onClick={onClose}
          className="flex size-11 items-center justify-center rounded-[14px] text-ink-3 hover:bg-white md:hidden"
        >
          <CloseIcon size={20} />
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <Link
          href="/chat"
          onClick={go}
          replace={open}
          transitionTypes={["tab"]}
          className="press flex h-12 items-center justify-center gap-2 rounded-2xl bg-ink px-3.5 text-[15px] font-bold text-white hover:bg-ink-2"
        >
          <PlusIcon /> New chat
        </Link>
        <label className="flex h-11 items-center gap-2 rounded-[14px] border-2 border-transparent bg-white px-3 focus-within:border-violet">
          <SearchIcon size={16} className="text-muted" />
          <span className="sr-only">Search chats</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted focus-visible:outline-none md:text-sm"
          />
        </label>
      </div>

      <nav aria-label="Main">
        <ul className="flex flex-col gap-1">
          {MAIN.map(({ href, label, Icon }) => (
            <li key={href}>
              <Link
                href={href}
                onClick={go}
                replace={open}
                transitionTypes={["tab"]}
                aria-current={pathname === href ? "page" : undefined}
                className={`${navItem} ${pathname === href ? "bg-white text-ink" : "text-ink-3 hover:bg-white/70 hover:text-ink"}`}
              >
                <Icon /> {label}
                {href === "/agents" && <MarketDot />}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <section
        aria-labelledby="side-recent"
        className="flex min-h-[120px] flex-1 flex-col gap-0.5 md:min-h-0"
      >
        <h2
          id="side-recent"
          className="px-3.5 pb-1 text-xs font-bold tracking-[0.06em] text-muted uppercase"
        >
          Recent
        </h2>
        {shown.length === 0 && (
          <p className="px-3.5 text-sm text-muted">
            {query ? "No chats match." : "Your chats will show up here."}
          </p>
        )}
        <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1">
          {shown.map((c) => {
            const active = pathname === `/chat/${c.id}`;
            return (
              <li key={c.id}>
                <Link
                  href={`/chat/${c.id}`}
                  onClick={go}
                  replace={open}
                  transitionTypes={["nav-forward"]}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center truncate rounded-[14px] px-3.5 text-sm ${active ? "bg-lavender font-semibold text-ink" : "text-ink-3 hover:bg-white/70 hover:text-ink"}`}
                >
                  <span className="truncate">{c.title}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <InstallApp />
      <div className="flex flex-none items-stretch gap-2">
        <Link
          href="/settings"
          onClick={onClose}
          aria-current={pathname === "/settings" ? "page" : undefined}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl border-2 border-transparent bg-white px-3 py-2.5 hover:border-line aria-[current=page]:border-violet"
        >
          <span
            aria-hidden
            className="font-display flex size-9 flex-none items-center justify-center rounded-xl bg-peach text-[15px] font-extrabold text-peach-ink"
          >
            {(realName(me?.displayName) ?? "?").slice(0, 1).toUpperCase()}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-bold">
              {realName(me?.displayName) ?? (me?.isDemo ? "Demo" : "You")}
            </span>
            <span className="truncate text-xs text-muted">
              {me ? (me.isDemo ? "demo account · test funds" : "passkey account") : "…"}
            </span>
          </span>
          <span className="sr-only">Settings</span>
          <SettingsIcon size={16} className="ml-auto flex-none text-muted" />
        </Link>
        <button
          type="button"
          aria-label="Sign out"
          onClick={signOut}
          className="flex w-12 flex-none items-center justify-center rounded-2xl bg-white text-ink-3 hover:bg-lavender hover:text-ink"
        >
          <ExitIcon />
        </button>
      </div>
    </aside>
  );
}
