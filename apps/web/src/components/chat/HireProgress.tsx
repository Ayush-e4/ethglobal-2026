import { CheckIcon } from "../icons";
import { GLANCE_LABELS, type Glance, type Step } from "./hire-steps";

/** Three steps across: paid into safekeeping, working, done. Or one plain line if it ended otherwise. */
export function HireGlance({ glance }: { glance: Glance }) {
  if (glance.kind === "note")
    return (
      <p
        role="status"
        className={`rounded-[18px] bg-white px-4 py-3.5 text-[15px] font-semibold ${glance.tone === "bad" ? "text-bad" : "text-ink"}`}
      >
        {glance.text}
      </p>
    );
  return (
    <ol aria-label="Progress" className="grid grid-cols-3 rounded-[22px] bg-white px-2 py-4">
      {GLANCE_LABELS.map((label, i) => {
        const state = glance.states[i];
        return (
          <li key={label} className="relative flex flex-col items-center gap-2 px-1 text-center">
            {i > 0 && (
              <span
                aria-hidden
                className={`absolute top-[13px] right-1/2 left-[-50%] z-0 h-0.5 ${state === "todo" ? "bg-line" : "bg-ok"}`}
              />
            )}
            <span
              aria-hidden
              className={`relative z-10 flex size-7 items-center justify-center rounded-full ${
                state === "done"
                  ? "bg-ok text-white"
                  : state === "now"
                    ? "bg-butter ring-4 ring-butter/60"
                    : "border-2 border-line-2 bg-white"
              }`}
            >
              {state === "done" && <CheckIcon size={14} />}
              {state === "now" && (
                <span className="size-2.5 animate-pulse rounded-full bg-saffron motion-reduce:animate-none" />
              )}
            </span>
            <span
              className={`text-[13px] leading-snug ${state === "todo" ? "text-muted" : "font-semibold text-ink"}`}
            >
              {state === "now" && <span className="sr-only">Now: </span>}
              {state === "done" && <span className="sr-only">Done: </span>}
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const DOT: Record<Step["state"], string> = {
  done: "bg-ok",
  now: "bg-saffron ring-4 ring-butter animate-pulse motion-reduce:animate-none",
  todo: "border-2 border-line-2 bg-white",
  bad: "bg-bad",
};

/** Every step, with times: a dot per step, joined by a line; the current one pulses. */
export function Timeline({ label, steps }: { label: string; steps: Step[] }) {
  return (
    <ol aria-label={label} className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.id} className="relative flex gap-3 pb-2.5 last:pb-0">
          {i < steps.length - 1 && (
            <span aria-hidden className="absolute top-4 bottom-0 left-[5px] w-0.5 bg-line" />
          )}
          <span
            aria-hidden
            className={`relative mt-1 size-3 flex-none rounded-full ${DOT[s.state]}`}
          />
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
            <span
              className={
                s.state === "todo"
                  ? "text-muted"
                  : s.state === "bad"
                    ? "font-bold text-bad"
                    : s.state === "now"
                      ? "font-bold text-ink"
                      : "text-ink-2"
              }
            >
              {s.state === "now" && <span className="sr-only">Now: </span>}
              {s.label}
            </span>
            {s.detail && <span className="text-xs text-muted">{s.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
