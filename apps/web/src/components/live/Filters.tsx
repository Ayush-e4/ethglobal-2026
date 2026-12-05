import type { FilterId } from "@/lib/live-filter";
import { FILTERS } from "@/lib/live-filter";

/** Each filter in the colour of the records it keeps (the pills on the rows match). */
const TINT: Record<FilterId, string> = {
  all: "bg-white text-ink-2 ring-1 ring-line-2",
  hires: "bg-butter text-butter-ink",
  auctions: "bg-lavender text-lavender-ink",
  agents: "bg-sky text-sky-ink",
  deliveries: "bg-mint text-mint-ink",
  payouts: "bg-mint text-mint-ink",
  listings: "bg-side text-ink-2 ring-1 ring-line",
};

/** The filter chips: one is pressed at a time; each shows how many records it would keep. */
export function Filters({
  value,
  counts,
  onChange,
}: {
  value: FilterId;
  counts: Record<FilterId, number>;
  onChange: (id: FilterId) => void;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
      <legend className="sr-only">Show</legend>
      {FILTERS.map((f) => {
        const on = f.id === value;
        return (
          <button
            key={f.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(f.id)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-bold ${on ? "bg-ink text-white" : `${TINT[f.id]} hover:brightness-95`}`}
          >
            {f.name}
            <span
              className={`rounded-full px-1.5 text-[12px] tabular-nums ${on ? "bg-white/20" : "bg-white/70"}`}
            >
              {counts[f.id]}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}
