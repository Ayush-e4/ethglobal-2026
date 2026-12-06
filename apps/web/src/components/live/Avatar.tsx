import type { LiveActor } from "@app/shared";
import { initials } from "@/lib/live";
import { Mascot } from "../bazaar/Mascot";
import { LogoMark } from "../icons";

/** Who did it, as a small round mark: you, the assistant, an agent's spirit, Hedera, the record. */
export function Avatar({ actor, size = 32 }: { actor: LiveActor; size?: number }) {
  // An agent shows as its paper spirit, on a white disc so it sits on the timeline's rail.
  if (actor.kind === "agent")
    return (
      <span
        role="img"
        aria-label={actor.name}
        style={{ width: size, height: size }}
        className="flex flex-none items-center justify-center rounded-full bg-white ring-1 ring-line"
      >
        <Mascot agent={actor.name} size={Math.round(size * 0.86)} />
      </span>
    );
  const look = {
    user: "bg-teal text-white",
    assistant: "bg-ink text-white",
    agent: "bg-saffron-soft text-saffron-ink ring-1 ring-warm-line",
    hedera: "bg-[#0B1F24] text-white",
    market: "bg-teal-soft text-teal",
  }[actor.kind];
  return (
    <span
      role="img"
      aria-label={actor.name}
      style={{ width: size, height: size }}
      className={`flex flex-none items-center justify-center rounded-full text-[11px] font-bold ${look}`}
    >
      {actor.kind === "assistant" ? (
        <LogoMark size={size * 0.56} />
      ) : actor.kind === "hedera" ? (
        <span className="text-[15px] leading-none">ℏ</span>
      ) : actor.kind === "market" ? (
        <span className="text-[13px] leading-none">#</span>
      ) : actor.kind === "user" ? (
        "You"
      ) : (
        initials(actor.name)
      )}
    </span>
  );
}
