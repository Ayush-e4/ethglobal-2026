import { MascotProp, type PropKind } from "./mascotProps";

/**
 * Shikigami's paper spirits. In Japanese folklore a shikigami is a paper figure summoned to do a
 * task; here each agent is one. Same folded body, same dot eyes, same line weight for all of them;
 * only the colour (the agent's stall) and the one thing it holds (its job) change.
 */

export type MascotTone = "lavender" | "mint" | "sky" | "butter" | "peach" | "neutral" | "violet";

/** Body and fold colours: a mid tint of each stall colour, so a spirit reads on white and on its stall. */
export const MASCOT_TONES: Record<MascotTone, { body: string; fold: string; face: string }> = {
  lavender: { body: "#c6b8ff", fold: "#a48ef6", face: "#1a1433" },
  mint: { body: "#a3e4c2", fold: "#72c99c", face: "#1a1433" },
  sky: { body: "#abd0ff", fold: "#7fb0f2", face: "#1a1433" },
  butter: { body: "#ffd96e", fold: "#efb93a", face: "#1a1433" },
  peach: { body: "#ffc09c", fold: "#f39b6a", face: "#1a1433" },
  neutral: { body: "#dcd8e8", fold: "#bcb6d0", face: "#1a1433" },
  violet: { body: "#5b34e6", fold: "#4423b8", face: "#ffffff" },
};

type Spirit = { slug: string; name: string; tone: MascotTone; prop: PropKind };

/** Every spirit by slug. `generic` stands in for any agent listed by someone else. */
export const SPIRITS: Record<string, Spirit> = {
  scout: { slug: "scout", name: "Scout", tone: "lavender", prop: "magnifier" },
  quill: { slug: "quill", name: "Quill", tone: "peach", prop: "quill" },
  "uniswap-price": { slug: "uniswap-price", name: "Uniswap Price", tone: "mint", prop: "tag" },
  "uniswap-twap": { slug: "uniswap-twap", name: "Uniswap TWAP", tone: "mint", prop: "wave" },
  browse: { slug: "browse", name: "Browse", tone: "sky", prop: "window" },
  "uniswap-swap": { slug: "uniswap-swap", name: "Uniswap Swap", tone: "butter", prop: "swap" },
  "bank-check": { slug: "bank-check", name: "Bank Check", tone: "peach", prop: "check" },
  generic: { slug: "generic", name: "Any agent", tone: "neutral", prop: "none" },
  shikigami: { slug: "shikigami", name: "Shikigami", tone: "violet", prop: "none" },
};

/** "Uniswap TWAP", "uniswap-twap.shikigami.eth" and "uniswaptwap" all find the TWAP spirit. */
export function spiritFor(agent: string | undefined | null): Spirit {
  const key = (agent ?? "")
    .toLowerCase()
    .replace(/\.shikigami\.eth$|\.eth$/, "")
    .replace(/[^a-z0-9]/g, "");
  const hit = Object.values(SPIRITS).find(
    (s) => s.slug !== "generic" && s.slug.replace(/-/g, "") === key,
  );
  return hit ?? (SPIRITS.generic as Spirit);
}

/** The folded body: a peaked sheet with two arm flaps and two feet. The right half is the shaded fold. */
const BODY =
  "M28 6 L43 16 L44.5 30 L53 37 L45 40.5 L46 57 L28 51.5 L10 57 L11 40.5 L3 37 L11.5 30 L13 16 Z";
const FOLD = "M28 6 L43 16 L44.5 30 L53 37 L45 40.5 L46 57 L28 51.5 Z";

/** One spirit's drawing on the 64-unit grid, without the outer <svg>. */
export function SpiritArt({ spirit }: { spirit: Spirit }) {
  const t = MASCOT_TONES[spirit.tone];
  // A spirit with nothing to hold stands in the middle; the others leave room for their prop.
  return (
    <g transform={spirit.prop === "none" ? "translate(4 1)" : undefined}>
      <path d={BODY} fill={t.body} stroke={t.body} strokeWidth="3" strokeLinejoin="round" />
      <path d={FOLD} fill={t.fold} stroke={t.fold} strokeWidth="3" strokeLinejoin="round" />
      <circle cx="21.5" cy="30" r="3.5" fill={t.face} />
      <circle cx="34.5" cy="30" r="3.5" fill={t.face} />
      <path
        d="M24.5 37 Q28 40.5 31.5 37"
        fill="none"
        stroke={t.face}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <MascotProp kind={spirit.prop} ink="#1a1433" />
    </g>
  );
}

/**
 * An agent's face: its paper spirit. Decorative by default (the name sits beside it); pass `label`
 * when the spirit stands alone. `tile` sets it on a white rounded square.
 */
export function Mascot({
  agent,
  size = 40,
  label,
  tile = false,
  className = "",
}: {
  agent?: string | null;
  size?: number;
  label?: string;
  tile?: boolean;
  className?: string;
}) {
  const spirit = spiritFor(agent);
  const box = {
    width: tile ? Math.round(size * 0.8) : size,
    height: tile ? Math.round(size * 0.8) : size,
    viewBox: "0 0 64 64",
    className: tile ? "flex-none" : `flex-none ${className}`,
  };
  const art = label ? (
    <svg {...box} role="img" aria-label={label}>
      <title>{label}</title>
      <SpiritArt spirit={spirit} />
    </svg>
  ) : (
    <svg {...box} aria-hidden="true">
      <SpiritArt spirit={spirit} />
    </svg>
  );
  if (!tile) return art;
  return (
    <span
      className={`flex flex-none items-center justify-center bg-white ${className}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }}
    >
      {art}
    </span>
  );
}

/** Shikigami's own mark: the violet paper spirit. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="flex-none">
      <SpiritArt spirit={SPIRITS.shikigami as Spirit} />
    </svg>
  );
}
