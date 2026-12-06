import type { CSSProperties } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { BOX, BOX_WIDE, CARD, type Layout, wellCentre } from "./layout";
import { Ask, BidCard, Check, Coin, EscrowBox, Paid, Spirit, Tag } from "./parts";
import { C } from "./theme";
import { T } from "./timing";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/**
 * One job on the market, start to finish: a request, two bids, the ranking, the money held in
 * escrow, the work delivered, Hedera paying the agent. Then it all eases away and loops.
 */
export function Hero({ layout: L, scale = 1 }: { layout: Layout; scale?: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const sp = (at: number, damping = 16) =>
    spring({ frame: frame - at, fps, config: { damping, stiffness: 110, mass: 0.9 } });

  // Arrivals: rise a little and fade in.
  const rise = (p: number, by = 40): CSSProperties => ({
    opacity: interpolate(p, [0, 0.6], [0, 1], clamp),
    translate: `0 ${(1 - p) * by}px`,
  });
  // The ending: everything eases down and away together, leaving the blank first frame.
  const leave = interpolate(frame, [T.leave, T.gone], [0, 1], clamp);

  const ask = sp(T.ask);
  const quill = sp(T.quill);
  const scout = sp(T.scout);
  const rank = sp(T.rank, 18); // 0: Quill above Scout (Quill bid first); 1: Scout ranked first
  const tags = sp(T.tags);
  const box = sp(T.box);
  const done = sp(T.done);
  const paid = sp(T.paid);

  const [s0, s1] = L.card.slots;
  const quillY = interpolate(rank, [0, 1], [s0, s1]);
  const scoutY = interpolate(rank, [0, 1], [s1, s0]);
  const cardW = CARD.w * L.card.s;
  // While the two pass each other, Scout steps out to the right and Quill to the left.
  const pass = Math.sin(Math.min(Math.max(rank, 0), 1) * Math.PI);

  // The coin: out of Scout's card on the right, then into the escrow's well, never over words.
  const fly = interpolate(frame, [T.coin, T.drop], [0, 1], clamp);
  const ease = fly < 0.5 ? 2 * fly * fly : 1 - (-2 * fly + 2) ** 2 / 2;
  const from = { x: L.card.x + cardW + 54 * L.card.s, y: s0 + (CARD.h / 2) * L.card.s };
  const to = wellCentre(L);
  const boxW = (L.box.wide ? BOX_WIDE.w : BOX.w) * L.box.s;
  // Hugging: down the margin first (y leads), then in to the well (x follows).
  const kx = L.arc.hug ? fly ** 3 : ease;
  const ky = L.arc.hug ? 1 - (1 - fly) ** 3 : ease;
  const coinX = interpolate(kx, [0, 1], [from.x, to.x]);
  const coinY = interpolate(ky, [0, 1], [from.y, to.y]) - Math.sin(ease * Math.PI) * L.arc.lift;
  const coinIn = interpolate(frame, [T.coin, T.coin + 8], [0, 1], clamp);
  const coinGone = interpolate(frame, [T.drop - 6, T.drop + 2], [1, 0], clamp);
  const coinScale = interpolate(frame, [T.drop - 8, T.drop + 2], [1, 0.4], clamp);
  const bump = spring({ frame: frame - T.drop, fps, config: { damping: 9, stiffness: 180 } });
  const boxBump = 1 + Math.sin(Math.min(bump, 1) * Math.PI) * 0.04;
  // Scout's card dims a touch once it is hired, so the eye follows the money.
  const hired = interpolate(frame, [T.coin, T.coin + 12], [0, 1], clamp);

  return (
    <AbsoluteFill style={{ background: C.side, overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          transformOrigin: "0 0",
          scale: String(scale),
          opacity: 1 - leave,
          translate: `0 ${leave * 30}px`,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: L.ask.y,
            width: L.w,
            display: "flex",
            justifyContent: "center",
            scale: String(L.ask.s * interpolate(ask, [0, 1], [0.9, 1])),
            ...rise(ask, 20),
          }}
        >
          <Ask>
            <Spirit slug="generic" size={56} />A research brief on UNI
          </Ask>
        </div>

        <Placed x={L.card.x - pass * 40} y={quillY} s={L.card.s} style={rise(quill, 80)}>
          <BidCard
            slug="quill"
            name="Quill"
            ens="quill.shikigami.eth"
            price="0.0100"
            ring={0}
            tag={<Fade p={tags}>{<Tag label="Cheapest" tone="butter" />}</Fade>}
          />
        </Placed>
        <Placed x={L.card.x + pass * 60} y={scoutY} s={L.card.s} style={rise(scout, 80)}>
          <BidCard
            slug="scout"
            name="Scout"
            ens="scout.shikigami.eth"
            price="0.0137"
            ring={tags * (1 - hired * 0.5)}
            tag={<Fade p={tags}>{<Tag label="Best value" tone="violet" />}</Fade>}
          />
        </Placed>

        <Placed x={L.box.x} y={L.box.y} s={L.box.s} style={rise(box, 40)}>
          <EscrowBox wide={L.box.wide} style={{ scale: String(boxBump) }}>
            <div style={{ scale: String(done), opacity: interpolate(done, [0, 0.3], [0, 1]) }}>
              <Check p={interpolate(frame, [T.done + 4, T.done + 18], [0, 1], clamp)} size={104} />
            </div>
          </EscrowBox>
        </Placed>

        <div
          style={{
            position: "absolute",
            left: coinX,
            top: coinY,
            translate: "-50% -50%",
            scale: String(coinScale * L.card.s),
            opacity: coinIn * coinGone,
          }}
        >
          <Coin />
        </div>

        <div
          style={{
            position: "absolute",
            left: L.paid.x ?? L.box.x,
            width: L.paid.w ?? boxW,
            top: L.paid.y,
            display: "flex",
            justifyContent: "center",
            scale: String((L.paid.s ?? L.box.s) * interpolate(paid, [0, 1], [0.85, 1])),
            ...rise(paid, 30),
          }}
        >
          <Paid />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

function Placed({
  x,
  y,
  s,
  style,
  children,
}: {
  x: number;
  y: number;
  s: number;
  style?: CSSProperties;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        transformOrigin: "0 0",
        scale: String(s),
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Fade({ p, children }: { p: number; children: React.ReactNode }) {
  return (
    <span style={{ display: "inline-flex", opacity: p, scale: String(0.8 + 0.2 * p) }}>
      {children}
    </span>
  );
}
