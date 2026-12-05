import Link from "next/link";

/** The market's face: a violet tile that smiles. */
export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 34 34" aria-hidden="true" className="flex-none">
      <rect width="34" height="34" rx="11" fill="#5b34e6" />
      <circle cx="12" cy="14" r="3.2" fill="#ffffff" />
      <circle cx="22" cy="14" r="3.2" fill="#ffffff" />
      <path
        d="M10.5 21.5c2 2 4 3 6.5 3s4.5-1 6.5-3"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-11 items-center gap-2.5 font-display text-[22px] font-extrabold text-ink"
    >
      <BrandMark />
      Shikigami
    </Link>
  );
}
