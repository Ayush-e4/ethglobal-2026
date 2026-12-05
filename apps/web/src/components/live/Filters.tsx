import type { FilterId } from "@/lib/live-filter";
import { FILTERS } from "@/lib/live-filter";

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
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold ${
              on
                ? "border-teal bg-teal text-white"
                : "border-line-2 bg-white text-ink-2 hover:border-teal hover:text-teal"
            }`}
          >
            {f.name}
            <span
              className={`rounded-full px-1.5 text-[12px] tabular-nums ${on ? "bg-white/20" : "bg-bubble text-ink-3"}`}
            >
              {counts[f.id]}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}
