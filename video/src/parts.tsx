import type { CSSProperties, ReactNode } from "react";
import { Img, staticFile } from "remotion";
import { BOX, CARD } from "./layout";
import { C, display, text } from "./theme";

/** A paper spirit, from the website's own files (rendered with --public-dir ../apps/web/public). */
export function Spirit({ slug, size }: { slug: string; size: number }) {
  return <Img src={staticFile(`mascots/${slug}.svg`)} style={{ width: size, height: size }} />;
}

export function Ask({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 18,
        height: 96,
        padding: "0 44px",
        borderRadius: 48,
        background: C.ink,
        color: "#fff",
        fontFamily: text,
        fontWeight: 700,
        fontSize: 40,
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </div>
  );
}

export function Tag({ label, tone }: { label: string; tone: "violet" | "butter" }) {
  return (
    <span
      style={{
        padding: "6px 16px",
        whiteSpace: "nowrap",
        borderRadius: 999,
        fontFamily: text,
        fontWeight: 700,
        fontSize: 22,
        background: tone === "violet" ? C.violet : C.butter,
        color: tone === "violet" ? "#fff" : C.butterInk,
      }}
    >
      {label}
    </span>
  );
}

/** One bid: the agent's spirit, name, verified ENS name, price, and (once ranked) its tag. */
export function BidCard({
  slug,
  name,
  ens,
  price,
  tag,
  ring,
}: {
  slug: string;
  name: string;
  ens: string;
  price: string;
  tag: ReactNode;
  ring: number;
}) {
  return (
    <div
      style={{
        width: CARD.w,
        height: CARD.h,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        gap: 26,
        padding: "0 36px 0 28px",
        borderRadius: 36,
        background: "#fff",
        boxShadow: `0 0 0 ${ring * 4}px ${C.violet}, 0 18px 40px -24px rgba(26,20,51,0.35)`,
      }}
    >
      <Spirit slug={slug} size={104} />
      <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span style={{ fontFamily: display, fontWeight: 800, fontSize: 42, color: C.ink }}>
            {name}
          </span>
          {tag}
        </div>
        <span style={{ fontFamily: text, fontWeight: 700, fontSize: 22, color: C.mintInk }}>
          {ens}
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
        <span style={{ fontFamily: display, fontWeight: 800, fontSize: 48, color: C.ink }}>
          {price}
        </span>
        <span style={{ fontFamily: text, fontWeight: 500, fontSize: 20, color: C.muted }}>
          test USDC
        </span>
      </div>
    </div>
  );
}

/** The escrow: a butter box with a slot on top. `children` is what shows inside (the check). */
export function EscrowBox({ children, style }: { children?: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        width: BOX.w,
        height: BOX.h,
        boxSizing: "border-box",
        position: "relative",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 6,
        paddingBottom: 36,
        borderRadius: 40,
        background: C.butter,
        ...style,
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 34,
          width: 200,
          height: 18,
          borderRadius: 9,
          background: C.butterInk,
          opacity: 0.85,
        }}
      />
      <div style={{ position: "absolute", top: 82, display: "flex" }}>{children}</div>
      <span style={{ fontFamily: display, fontWeight: 800, fontSize: 40, color: C.ink }}>
        Escrow on Hedera
      </span>
      <span style={{ fontFamily: text, fontWeight: 500, fontSize: 24, color: C.butterInk }}>
        Held until the work is done
      </span>
    </div>
  );
}

/** The chosen bid's money, as a coin with its amount. */
export function Coin({ label }: { label: string }) {
  return (
    <div
      style={{
        height: 64,
        padding: "0 26px",
        display: "flex",
        alignItems: "center",
        borderRadius: 32,
        background: C.saffron,
        boxShadow: `inset 0 0 0 5px #f8c56f`,
        fontFamily: display,
        fontWeight: 800,
        fontSize: 32,
        color: C.ink,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </div>
  );
}

/** A tick that draws itself: `p` runs 0 to 1. */
export function Check({ p, size }: { p: number; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="24" fill={C.mint} />
      <path
        d="M14 25 L21 32 L34 17"
        fill="none"
        stroke={C.mintInk}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="34"
        strokeDashoffset={34 * (1 - p)}
      />
    </svg>
  );
}

export function Paid() {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 16,
        height: 84,
        padding: "0 34px 0 18px",
        borderRadius: 42,
        background: C.mint,
        fontFamily: text,
        fontWeight: 700,
        fontSize: 34,
        color: C.mintInk,
        whiteSpace: "nowrap",
      }}
    >
      <Spirit slug="scout" size={60} />
      Hedera paid Scout
    </div>
  );
}
