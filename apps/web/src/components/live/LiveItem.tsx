import type { LiveEvent } from "@app/shared";
import { usdc } from "@/lib/api";
import { clock, countdown } from "@/lib/live";
import { Avatar } from "./Avatar";
import { Proofs } from "./Proofs";

const NODE: Record<LiveEvent["state"], string> = {
  done: "",
  now: "ring-2 ring-teal ring-offset-2 ring-offset-white",
  next: "opacity-40 saturate-0",
  bad: "ring-2 ring-bad ring-offset-2 ring-offset-white",
};

/** The line for money: "−0.02 USDC" going out, "+0.02 USDC" coming back. */
function Amount({ e }: { e: LiveEvent }) {
  if (!e.amountUnits) return null;
  const sign = e.direction === "in" ? "+" : e.direction === "out" ? "−" : "";
  const tone = e.direction === "in" ? "bg-ok-soft text-ok" : "bg-bubble text-ink-2";
  return (
    <span className={`rounded-md px-1.5 py-0.5 font-mono text-[12px] font-semibold ${tone}`}>
      {sign}
      {usdc(e.amountUnits)} USDC
    </span>
  );
}

/** One step of the story: who, what, how much, and where to check it. `kids` hang beneath it. */
export function LiveItem({
  e,
  now,
  kids = [],
  last,
}: {
  e: LiveEvent;
  now: number;
  kids?: LiveEvent[];
  last: boolean;
}) {
  const left = e.endsAt ? Math.round((Date.parse(e.endsAt) - now) / 1000) : null;
  const counting = e.state === "now" && left !== null && left > 0;
  return (
    <li
      data-live-id={e.id}
      className={`relative flex gap-3 pb-5 last:pb-1 ${e.state === "next" ? "is-next" : ""}`}
    >
      {!last && (
        <span aria-hidden data-rail className="absolute top-9 bottom-0 left-4 w-px bg-line-2" />
      )}
      <div data-node className={`relative z-10 h-8 flex-none rounded-full ${NODE[e.state]}`}>
        <Avatar actor={e.actor} />
        {e.state === "now" && (
          <span
            aria-hidden
            className="absolute inset-0 -z-10 animate-ping rounded-full bg-teal/30 motion-reduce:hidden"
          />
        )}
      </div>
      <div
        className={`flex min-w-0 flex-1 flex-col gap-1.5 ${e.state === "next" ? "opacity-60" : ""}`}
      >
        <div className="flex items-start justify-between gap-3">
          <p
            className={`text-[14.5px] leading-snug font-semibold ${e.state === "bad" ? "text-bad" : "text-ink"}`}
          >
            {e.label}
          </p>
          <time
            dateTime={e.at}
            className="flex-none pt-0.5 font-mono text-[11px] text-muted tabular-nums"
          >
            {e.state === "next" ? "next" : clock(e.at)}
          </time>
        </div>
        {e.detail && <p className="text-[13px] leading-snug text-ink-3">{e.detail}</p>}
        {(e.amountUnits || counting) && (
          <div className="flex flex-wrap items-center gap-2">
            <Amount e={e} />
            {counting && (
              <span className="rounded-md bg-teal-soft px-1.5 py-0.5 font-mono text-[12px] font-semibold text-teal tabular-nums">
                {countdown(left)} left
              </span>
            )}
          </div>
        )}
        <Proofs proofs={e.proofs} />
        {kids.length > 0 && (
          <ul className="mt-2 flex flex-col border-l-2 border-warm-line pl-3">
            {kids.map((k, i) => (
              <LiveItem key={k.id} e={k} now={now} last={i === kids.length - 1} />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
