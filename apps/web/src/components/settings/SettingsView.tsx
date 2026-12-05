"use client";

import Link from "next/link";
import { realName, useSession } from "@/lib/session";
import { ExitIcon, PasskeyIcon, WalletIcon } from "../icons";
import { Alerts } from "../wallet/Alerts";
import { ConnectedApps } from "../wallet/ConnectedApps";
import { Devices } from "../wallet/Devices";
import { EmailSettings } from "../wallet/EmailSettings";
import { Travellers } from "../wallet/Travellers";
import { AboutYou } from "./AboutYou";
import { McpServers } from "./McpServers";
import { NameField } from "./NameField";
import { Reminders } from "./Reminders";
import { StandingOrders } from "./StandingOrders";

const ABOUT = [
  { href: "/security", label: "Security" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/status", label: "Status" },
  { href: "/docs", label: "Developer docs" },
];

/** Your account: who you are here, alerts, who you book for, connected apps and devices. */
export function SettingsView() {
  const { me, signOut } = useSession();
  if (!me) return <p className="p-10 text-center text-muted">Loading your settings…</p>;
  const name = realName(me.displayName) ?? (me.isDemo ? "Demo" : "You");

  return (
    <main className="mx-auto flex w-full max-w-[800px] flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 sm:pt-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-[34px] leading-tight font-extrabold sm:text-[44px]">Settings</h1>
        <p className="text-[15px] leading-relaxed text-ink-3">
          Your account, what it remembers about you, your reminders, the tools it can use for you,
          where alerts go, and the apps and devices that can use Shikigami for you. Money and
          spending limits are in{" "}
          <Link href="/wallet" className="font-semibold text-teal underline underline-offset-2">
            Wallet
          </Link>
          .
        </p>
      </div>

      <section
        aria-label="Your account"
        className="flex flex-wrap items-center gap-4 rounded-[24px] bg-side p-4"
      >
        <span
          aria-hidden
          className="flex size-12 flex-none items-center justify-center font-display rounded-2xl bg-peach text-lg font-extrabold text-peach-ink"
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <NameField />
          <span className="flex items-center gap-1.5 text-sm text-ink-3">
            {me.isDemo ? (
              <>
                <WalletIcon size={15} className="flex-none" /> Demo account
              </>
            ) : (
              <>
                <PasskeyIcon size={15} className="flex-none" /> Passkey account
              </>
            )}
          </span>
        </span>
        <button
          type="button"
          onClick={() => void signOut()}
          className="flex min-h-11 items-center gap-2 rounded-[14px] border-2 border-line bg-white px-4 text-sm font-semibold"
        >
          <ExitIcon size={16} /> Sign out
        </button>
      </section>
      {me.isDemo && (
        <p className="rounded-[22px] bg-lavender px-4 py-3 text-sm leading-relaxed text-ink-3">
          A demo account is throwaway: it holds no personal data and gets no email. For your own
          wallet, sign out and create an account with a passkey.
        </p>
      )}

      <AboutYou />
      <Reminders />
      <StandingOrders />
      <McpServers />
      <Alerts />
      <EmailSettings />
      <Travellers />
      <ConnectedApps />
      {!me.isDemo && <Devices />}

      <nav aria-label="About Shikigami" className="flex flex-wrap gap-x-5 gap-y-2 pt-2 text-sm">
        {ABOUT.map((a) => (
          <Link key={a.href} href={a.href} className="text-ink-3 underline underline-offset-2">
            {a.label}
          </Link>
        ))}
      </nav>
    </main>
  );
}
