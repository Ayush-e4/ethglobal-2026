import type { CSSProperties, ReactNode } from "react";
import { Img, staticFile } from "remotion";
import { BOX, BOX_WIDE, CARD, WELL } from "./layout";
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

/**
 * The escrow: a butter box with a round well where the money lands and the tick appears. Tall
 * (well on top, words below) or wide (words left, well right).
 */
export function EscrowBox({
  wide = false,
  children,
  style,
}: {
  wide?: boolean;
  children?: ReactNode;
  style?: CSSProperties;
}) {
  const size = wide ? BOX_WIDE : BOX;
  return (
    <div
      style={{
        width: size.w,
        height: size.h,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: wide ? "row-reverse" : "column",
        alignItems: "center",
        justifyContent: wide ? "space-between" : "center",
        gap: wide ? 28 : 26,
        padding: wide ? "0 40px 0 44px" : "0 32px",
        borderRadius: 40,
        background: C.butter,
        ...style,
      }}
    >
      <div
        style={{
          position: "relative",
          width: WELL,
          height: WELL,
          flex: "none",
          borderRadius: WELL,
          background: "rgba(255,255,255,0.6)",
          boxShadow: `inset 0 0 0 5px rgba(107,74,0,0.22)`,
        }}
      >
        <div style={{ position: "absolute", inset: 0 }}>{children}</div>
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: wide ? "flex-start" : "center",
          gap: 6,
        }}
      >
        <span style={{ fontFamily: display, fontWeight: 800, fontSize: 40, color: C.ink }}>
          Escrow on Hedera
        </span>
        <span style={{ fontFamily: text, fontWeight: 500, fontSize: 24, color: C.butterInk }}>
          Held until the work is done
        </span>
      </div>
    </div>
  );
}

/** The chosen bid's money: a plain coin, so it never covers the words it passes. */
export function Coin() {
  return (
    <div
      style={{
        width: 64,
        height: 64,
        borderRadius: 32,
        background: C.saffron,
        boxShadow: "inset 0 0 0 6px #f8c56f, 0 10px 20px -10px rgba(107,74,0,0.6)",
      }}
    />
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
