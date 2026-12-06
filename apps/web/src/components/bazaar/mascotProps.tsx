/**
 * The one thing each paper spirit holds, the sign of its job. Drawn on the same 64-unit grid as the
 * body, in the lower right where a spirit's arm is. Each prop is drawn twice: once fat and white (a
 * paper cut-out edge that keeps it clear of the body), then in ink.
 */

export type Pen = { ink: string; paper: string; w: (n: number) => number };

export type PropKind =
  | "magnifier"
  | "quill"
  | "tag"
  | "wave"
  | "window"
  | "swap"
  | "check"
  | "none";

const round = { strokeLinecap: "round", strokeLinejoin: "round" } as const;

function Magnifier({ ink, paper, w }: Pen) {
  return (
    <g {...round}>
      <path d="M53.5 48.5 L60 55" stroke={ink} strokeWidth={w(4.5)} />
      <circle cx="48" cy="43" r="7.5" fill={paper} stroke={ink} strokeWidth={w(3.2)} />
    </g>
  );
}

function Quill({ ink, paper, w }: Pen) {
  return (
    <g {...round}>
      <path
        d="M61 30 C52 32 45 41 44.5 53 C54 51 60.5 42 61 30 Z"
        fill={paper}
        stroke={ink}
        strokeWidth={w(3)}
      />
      <path d="M42 57 L56 37" stroke={ink} strokeWidth={w(3)} fill="none" />
    </g>
  );
}

function Tag({ ink, paper, w }: Pen) {
  return (
    <g {...round} transform="rotate(-18 51 45)">
      <path d="M40 38 H52 L60 45 L52 52 H40 Z" fill={paper} stroke={ink} strokeWidth={w(3.2)} />
      <circle cx="52.5" cy="45" r={w(2) - 0.4} fill={ink} />
    </g>
  );
}

function Wave({ ink, paper, w }: Pen) {
  return (
    <g {...round} fill="none">
      <rect
        x="39"
        y="35"
        width="23"
        height="20"
        rx="4"
        fill={paper}
        stroke={ink}
        strokeWidth={w(3)}
      />
      <path d="M43 49 C46 40 49 40 51 45 S56 50 58 41" stroke={ink} strokeWidth={w(3)} />
    </g>
  );
}

function Window({ ink, paper, w }: Pen) {
  return (
    <g {...round}>
      <rect
        x="39"
        y="35"
        width="23"
        height="20"
        rx="4"
        fill={paper}
        stroke={ink}
        strokeWidth={w(3)}
      />
      <path d="M39 41.5 H62" stroke={ink} strokeWidth={w(3)} />
      <circle cx="43.5" cy="38.4" r={w(1.2)} fill={ink} />
      <circle cx="47.5" cy="38.4" r={w(1.2)} fill={ink} />
    </g>
  );
}

function Swap({ ink, paper, w }: Pen) {
  return (
    <g {...round} fill="none">
      <circle cx="50.5" cy="45" r="5" fill={paper} />
      <path d="M43.5 42.5 A7.5 7.5 0 0 1 57 41" stroke={ink} strokeWidth={w(3)} />
      <path d="M53.5 40.5 L57.5 41.5 L58.5 37.5" stroke={ink} strokeWidth={w(3)} />
      <path d="M57.5 47.5 A7.5 7.5 0 0 1 44 49" stroke={ink} strokeWidth={w(3)} />
      <path d="M47.5 49.5 L43.5 48.5 L42.5 52.5" stroke={ink} strokeWidth={w(3)} />
    </g>
  );
}

function Check({ ink, paper, w }: Pen) {
  return (
    <g {...round} fill="none">
      <rect
        x="39"
        y="36"
        width="23"
        height="18"
        rx="4"
        fill={paper}
        stroke={ink}
        strokeWidth={w(3)}
      />
      <path d="M44.5 45 L48.5 49 L56.5 41" stroke={ink} strokeWidth={w(3.4)} />
    </g>
  );
}

const DRAW = {
  magnifier: Magnifier,
  quill: Quill,
  tag: Tag,
  wave: Wave,
  window: Window,
  swap: Swap,
  check: Check,
} as const;

/** The prop with its white cut-out edge underneath. */
export function MascotProp({ kind, ink }: { kind: PropKind; ink: string }) {
  if (kind === "none") return null;
  const Draw = DRAW[kind];
  return (
    <>
      <Draw ink="#ffffff" paper="#ffffff" w={(n) => n + 4} />
      <Draw ink={ink} paper="#ffffff" w={(n) => n} />
    </>
  );
}
