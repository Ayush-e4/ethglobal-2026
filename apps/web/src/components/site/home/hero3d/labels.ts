import { canvasTexture, fonts } from "./text";

/**
 * The chain's print: ENS name tags (waiting, verified, or a mismatch), the faces of the paper
 * blocks (a plain block, the escrow contract with its lock, the delivery hash, the payout), the
 * "delivered" card. Drawn on canvas in the page's fonts, like the tags.
 */

export type Check = "wait" | "ok" | "bad";

const INK = "#1a1433";
const MUTED = "#5f5a78";
const VIOLET = "#5b34e6";
const OK = "#0b7a4b";
const BAD = "#b42318";

function tick(c: CanvasRenderingContext2D, x: number, y: number, r: number, col: string) {
  c.strokeStyle = col;
  c.lineWidth = r * 0.32;
  c.lineCap = "round";
  c.lineJoin = "round";
  c.beginPath();
  c.moveTo(x - r * 0.45, y + r * 0.02);
  c.lineTo(x - r * 0.1, y + r * 0.36);
  c.lineTo(x + r * 0.48, y - r * 0.34);
  c.stroke();
}

function cross(c: CanvasRenderingContext2D, x: number, y: number, r: number, col: string) {
  c.strokeStyle = col;
  c.lineWidth = r * 0.32;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(x - r * 0.36, y - r * 0.36);
  c.lineTo(x + r * 0.36, y + r * 0.36);
  c.moveTo(x + r * 0.36, y - r * 0.36);
  c.lineTo(x - r * 0.36, y + r * 0.36);
  c.stroke();
}

/** An agent's ENS name on a white tag, with its check: grey dots, a green tick, or a red cross. */
export function nameTag(name: string) {
  let state: Check = "wait";
  const { tex, redraw } = canvasTexture(512, 160, (c) => {
    const f = fonts();
    c.fillStyle = state === "bad" ? "#fdecea" : "#ffffff";
    c.fillRect(0, 0, 512, 160);
    const col = state === "ok" ? OK : state === "bad" ? BAD : "#b9b3cf";
    c.fillStyle = col;
    c.beginPath();
    c.arc(70, 80, 40, 0, Math.PI * 2);
    c.fill();
    if (state === "ok") tick(c, 70, 80, 40, "#ffffff");
    else if (state === "bad") cross(c, 70, 80, 40, "#ffffff");
    else
      for (const dx of [-14, 0, 14]) {
        c.fillStyle = "#ffffff";
        c.beginPath();
        c.arc(70 + dx, 80, 5, 0, Math.PI * 2);
        c.fill();
      }
    c.textBaseline = "alphabetic";
    c.fillStyle = state === "bad" ? BAD : INK;
    c.font = `800 54px ${f.display}`;
    c.fillText(name, 132, 80);
    c.fillStyle = state === "bad" ? BAD : MUTED;
    c.font = `700 32px ${f.sans}`;
    c.fillText(state === "bad" ? "name mismatch" : ".shikigami.eth", 134, 124);
  });
  return {
    tex,
    set(next: Check) {
      if (next === state) return;
      state = next;
      redraw();
    },
  };
}

/** A padlock, shut or open, centred on (x, y). */
function padlock(c: CanvasRenderingContext2D, x: number, y: number, open: boolean, col: string) {
  c.strokeStyle = col;
  c.fillStyle = col;
  c.lineWidth = 12;
  c.lineCap = "round";
  c.beginPath();
  const lift = open ? 16 : 0;
  c.arc(x, y - 18 - lift, 24, Math.PI, open ? Math.PI * 1.95 : 0);
  if (!open) c.lineTo(x + 24, y - 4);
  c.moveTo(x - 24, y - 18 - lift);
  c.lineTo(x - 24, y - 4);
  c.stroke();
  c.beginPath();
  c.roundRect(x - 38, y - 6, 76, 58, 10);
  c.fill();
}

export type Face = "block" | "contract" | "delivered" | "paid";

/**
 * A block's front face (transparent where the paper shows through). The contract is blank
 * until it locks (white on violet, so it fades in with the colour), then opens when it pays.
 */
export function blockFace(kind: Face, n: number) {
  let state: "blank" | "locked" | "open" = kind === "contract" ? "blank" : "locked";
  const { tex, redraw } = canvasTexture(256, 256, (c) => {
    const f = fonts();
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    if (kind === "block") {
      c.fillStyle = VIOLET;
      c.font = `800 44px ${f.display}`;
      c.fillText("Hedera", 128, 120);
      c.fillStyle = MUTED;
      c.font = `700 26px ${f.sans}`;
      c.fillText(`block ${n}`, 128, 164);
    } else if (kind === "contract" && state !== "blank") {
      padlock(c, 128, 86, state === "open", "#ffffff");
      c.fillStyle = "#ffffff";
      c.font = `800 46px ${f.display}`;
      c.fillText("0.0137", 128, 194);
      c.font = `700 24px ${f.sans}`;
      c.fillText(state === "open" ? "USDC released" : "USDC locked", 128, 228);
    } else if (kind === "delivered") {
      c.fillStyle = VIOLET;
      c.font = `800 34px ${f.display}`;
      c.fillText("delivered", 128, 112);
      c.fillStyle = INK;
      c.font = `700 26px ${f.sans}`;
      c.fillText("0x7f3a…c21", 128, 158);
    } else if (kind === "paid") {
      tick(c, 128, 84, 54, OK);
      c.fillStyle = OK;
      c.font = `800 42px ${f.display}`;
      c.fillText("paid", 128, 176);
      c.font = `700 24px ${f.sans}`;
      c.fillText("0.0137 USDC", 128, 214);
    }
  });
  return {
    tex,
    set(next: "blank" | "locked" | "open") {
      if (next === state || kind !== "contract") return;
      state = next;
      redraw();
    },
  };
}

/** The little card the winner sends to the chain: its result's hash. */
export function deliveredCard() {
  return canvasTexture(512, 192, (c) => {
    const f = fonts();
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, 512, 192);
    c.fillStyle = VIOLET;
    c.font = `800 52px ${f.display}`;
    c.textBaseline = "alphabetic";
    c.fillText("Delivered", 36, 84);
    c.fillStyle = MUTED;
    c.font = `700 36px ${f.sans}`;
    c.fillText("hash 0x7f3a…c21", 36, 146);
  }).tex;
}
