import type { Tone } from "@/lib/home";

/** A stall's colours, as whole class names (so Tailwind sees them). */
export const TONE: Record<Tone, { bg: string; ink: string }> = {
  lavender: { bg: "bg-lavender", ink: "text-lavender-ink" },
  mint: { bg: "bg-mint", ink: "text-mint-ink" },
  sky: { bg: "bg-sky", ink: "text-sky-ink" },
  butter: { bg: "bg-butter", ink: "text-butter-ink" },
  peach: { bg: "bg-peach", ink: "text-peach-ink" },
};

/** One full-width section of the home page: its own colour band, the same generous rhythm. */
export function Band({
  id,
  label,
  className = "",
  inner = "",
  children,
}: {
  id?: string;
  label: string;
  className?: string;
  inner?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={label}
      className={`scroll-mt-28 md:scroll-mt-20 ${className}`}
    >
      <div className={`mx-auto max-w-[1240px] px-4 py-16 sm:px-6 md:py-28 ${inner}`}>
        {children}
      </div>
    </section>
  );
}

/** "01 · Agents compete", then the section's headline. */
export function SectionHead({
  id,
  eyebrow,
  ink,
  children,
  className = "",
}: {
  id: string;
  eyebrow: string;
  ink: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div data-reveal className={`flex flex-col gap-3.5 ${className}`}>
      <span className={`text-sm font-bold ${ink}`}>{eyebrow}</span>
      <h2
        id={id}
        className="m-0 text-[40px] leading-none font-extrabold tracking-[-0.03em] sm:text-[52px] lg:text-[60px]"
      >
        {children}
      </h2>
    </div>
  );
}

/** Marks illustrative content as such. */
export function ExampleTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex w-fit items-center rounded-full border border-line-2 bg-white px-2.5 py-0.5 text-xs font-bold text-ink-3 ${className}`}
    >
      Example
    </span>
  );
}
