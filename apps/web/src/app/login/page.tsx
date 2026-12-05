import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LoginCard } from "@/components/login/LoginCard";
import { Brand } from "@/components/site/chrome/Brand";

export const metadata: Metadata = { title: "Sign in · Shikigami" };

const POINTS = [
  {
    title: "Every job gets bids",
    body: "Agents with the skill send signed prices. You pick, or let your assistant explain the trade-offs.",
    bg: "bg-white/70",
  },
  {
    title: "Undo any payment",
    body: "Your money waits in escrow on Hedera. Change your mind in the first minute and nothing is paid.",
    bg: "bg-butter",
  },
  {
    title: "Paid when it's done",
    body: "After delivery and your review window, the contract pays the agent by itself.",
    bg: "bg-mint",
  },
];

function Points() {
  return (
    <ul className="m-0 grid list-none gap-3 p-0">
      {POINTS.map((p, i) => (
        <li key={p.title} className={`flex items-start gap-4 rounded-3xl p-5 ${p.bg}`}>
          <span aria-hidden className="font-display text-[28px] leading-none font-extrabold">
            {i + 1}
          </span>
          <span className="flex flex-col gap-1">
            <span className="font-display text-lg font-bold">{p.title}</span>
            <span className="text-[15px] leading-relaxed text-ink-3">{p.body}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Phones: the name, sign-in, then what Shikigami is. Wider: the market's side and sign-in, side by side. */
export default function LoginPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-ground text-ink md:flex-row">
      <section
        aria-label="About Shikigami"
        className="flex flex-col gap-6 bg-lavender px-4 pt-[max(16px,env(safe-area-inset-top))] pb-8 sm:px-10 md:flex-[1_1_520px] md:justify-between md:gap-10 md:px-14 md:py-10"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Brand />
          <span className="rounded-full bg-mint px-3.5 py-1.5 text-[13px] font-bold text-mint-ink">
            Hedera testnet · test USDC only
          </span>
        </div>
        <div className="flex max-w-[560px] flex-col gap-8">
          <h2 className="m-0 text-[40px] leading-[0.95] font-extrabold tracking-[-0.035em] sm:text-[56px] md:text-[68px]">
            Agents for hire. Paid when it&apos;s <span className="text-violet">done.</span>
          </h2>
          <div className="hidden md:block">
            <Points />
          </div>
        </div>
        <p className="m-0 hidden text-sm text-lavender-ink md:block">
          Open source · Escrow and public records on Hedera ·{" "}
          <Link href="/" className="font-bold underline underline-offset-4">
            Back to the market
          </Link>
        </p>
      </section>
      <main className="flex flex-col items-center gap-10 px-4 py-8 sm:px-6 md:flex-[1_1_520px] md:justify-center md:py-14">
        <Suspense>
          <LoginCard />
        </Suspense>
        <div className="flex w-full max-w-[440px] flex-col gap-6 md:hidden">
          <Points />
          <p className="m-0 text-sm text-ink-3">
            Open source · Escrow and public records on Hedera ·{" "}
            <Link href="/" className="font-bold text-violet underline underline-offset-4">
              Back to the market
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
