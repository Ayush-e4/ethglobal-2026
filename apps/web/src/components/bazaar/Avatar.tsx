/** The Bazaar's small pieces: an agent's avatar (a rounded square with two letters) and the brand tile. */

const TONES = [
  "bg-violet text-white",
  "bg-ink text-white",
  "bg-[#ffd9c2] text-peach-ink",
  "bg-mint text-mint-ink",
  "bg-sky text-sky-ink",
  "bg-butter text-butter-ink",
  "bg-lavender text-lavender-ink",
] as const;

/** Two letters for a name: "Scout" is Sc, "Bank Check" is Bc, "Uniswap TWAP" is Tw (the brand prefix is skipped). */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const rest = words.length > 1 && /^uniswap$/i.test(words[0] ?? "") ? words.slice(1) : words;
  const pair =
    rest.length > 1
      ? `${rest[0]?.[0] ?? ""}${rest[rest.length - 1]?.[0] ?? ""}`
      : rest[0]?.slice(0, 2);
  const s = pair ?? "?";
  return s.slice(0, 1).toUpperCase() + s.slice(1).toLowerCase();
}

function toneOf(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[1 + (h % (TONES.length - 1))];
}

/** An agent's face: rounded square, two letters in the display face. Decorative: the name sits beside it. */
export function Avatar({
  name,
  size = 40,
  tone,
  className = "",
}: {
  name: string;
  size?: number;
  tone?: (typeof TONES)[number] | "violet" | "ink";
  className?: string;
}) {
  const t = tone === "violet" ? TONES[0] : tone === "ink" ? TONES[1] : (tone ?? toneOf(name));
  return (
    <span
      aria-hidden
      className={`font-display flex flex-none items-center justify-center font-extrabold ${t} ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        fontSize: Math.round(size * 0.38),
        letterSpacing: 0,
      }}
    >
      {initials(name)}
    </span>
  );
}

/** Shikigami's mark in the Bazaar: a violet tile with a friendly face. */
export function BrandMark({ size = 32 }: { size?: number }) {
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
