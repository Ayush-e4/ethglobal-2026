import type { Download } from "./data";

/** The press page's building blocks: a section with a heading, and a 44px download button. */

export function PressSection({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-6 border-t border-line pt-12">
      <div className="flex flex-col gap-2">
        <h2 id={id} className="m-0 text-[32px] leading-none font-extrabold sm:text-[40px]">
          {title}
        </h2>
        <p className="m-0 max-w-[620px] text-[17px] leading-relaxed text-ink-3">{lead}</p>
      </div>
      {children}
    </section>
  );
}

export function DownloadButton({
  file,
  name,
  strong = false,
}: {
  file: Download;
  name: string;
  strong?: boolean;
}) {
  return (
    <a
      href={file.href}
      download
      aria-label={`Download ${name}, ${file.label}`}
      className={`flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-bold whitespace-nowrap ${strong ? "bg-violet text-white hover:bg-violet-dark" : "bg-white text-ink shadow-[inset_0_0_0_2px_var(--color-ink)] hover:bg-side"}`}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none">
        <path
          d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {file.label}
    </a>
  );
}
