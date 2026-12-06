import { CanvasTexture, SRGBColorSpace } from "three";

/**
 * Words printed on paper: a price tag and the job slip are drawn on a 2D canvas in the page's own
 * fonts and colours, then laid on the paper as a texture.
 */

export function fonts() {
  const style = getComputedStyle(document.documentElement);
  const sans = style.getPropertyValue("--font-dm-sans").trim() || "system-ui";
  const display = style.getPropertyValue("--font-bricolage").trim() || sans;
  return { sans: `${sans}, system-ui, sans-serif`, display: `${display}, ${sans}, sans-serif` };
}

export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  // Drawn at twice the size it's laid out in, so the print stays sharp up close.
  const canvas = document.createElement("canvas");
  canvas.width = w * 2;
  canvas.height = h * 2;
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  const redraw = (fn = draw) => {
    const c = canvas.getContext("2d");
    if (!c) return;
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.clearRect(0, 0, w, h);
    fn(c);
    tex.needsUpdate = true;
  };
  redraw();
  return { tex, redraw };
}

/** A bid's price tag: the stall colour, the price large, and a little violet seal: it's signed. */
export function priceTexture(price: string, bg: string, ink: string) {
  return canvasTexture(512, 256, (c) => {
    const f = fonts();
    c.fillStyle = bg;
    c.fillRect(0, 0, 512, 256);
    c.fillStyle = ink;
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    c.font = `800 112px ${f.display}`;
    c.fillText(price, 256, 136);
    // "USDC  (✓ signed)": the seal is a violet disc with a tick, the word beside it.
    c.font = `700 38px ${f.sans}`;
    c.textAlign = "left";
    const usdc = "USDC";
    const signed = "signed";
    const wU = c.measureText(usdc).width;
    const wS = c.measureText(signed).width;
    const total = wU + 28 + 40 + 10 + wS;
    let x = 256 - total / 2;
    c.globalAlpha = 0.85;
    c.fillText(usdc, x, 210);
    c.globalAlpha = 1;
    x += wU + 28;
    c.fillStyle = "#5b34e6";
    c.beginPath();
    c.arc(x + 20, 197, 20, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = "#ffffff";
    c.lineWidth = 6;
    c.lineCap = "round";
    c.lineJoin = "round";
    c.beginPath();
    c.moveTo(x + 11, 198);
    c.lineTo(x + 18, 205);
    c.lineTo(x + 30, 190);
    c.stroke();
    c.fillStyle = "#5b34e6";
    c.fillText(signed, x + 50, 210);
  }).tex;
}

/** Fit what someone asked for on two short lines. */
export function slipLines(text: string, perLine = 24): [string, string] {
  const words = text.trim().replace(/\s+/g, " ").split(" ");
  let a = "";
  let i = 0;
  for (; i < words.length; i++) {
    const next = a ? `${a} ${words[i]}` : (words[i] ?? "");
    if (next.length > perLine && a) break;
    a = next.slice(0, perLine + 4);
  }
  let b = words.slice(i).join(" ");
  if (b.length > perLine) b = `${b.slice(0, perLine - 1).trimEnd()}…`;
  return [a, b];
}

/**
 * The request card: white paper, "Request" and its budget, and the words of the job. Redrawn as
 * someone types.
 */
export function slipTexture() {
  let words = "A research brief on UNI";
  const { tex, redraw } = canvasTexture(768, 256, (c) => {
    const f = fonts();
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, 768, 256);
    c.fillStyle = "#5b34e6";
    c.beginPath();
    c.arc(62, 62, 13, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#5f5a78";
    c.font = `700 34px ${f.sans}`;
    c.textBaseline = "middle";
    c.fillText("Request", 88, 63);
    // The budget, as a small lavender chip on the right.
    c.font = `700 30px ${f.sans}`;
    const budget = "up to 0.02 USDC";
    const bw = c.measureText(budget).width + 36;
    c.fillStyle = "#ece7ff";
    c.beginPath();
    c.roundRect(768 - 40 - bw, 38, bw, 50, 25);
    c.fill();
    c.fillStyle = "#2d1785";
    c.fillText(budget, 768 - 40 - bw + 18, 64);
    const [l1, l2] = slipLines(words, 23);
    c.fillStyle = "#1a1433";
    c.font = `800 56px ${f.display}`;
    c.textBaseline = "alphabetic";
    c.fillText(l1, 46, l2 ? 152 : 172);
    if (l2) c.fillText(l2, 46, 220);
  });
  return {
    tex,
    set(text: string) {
      const next = text.trim() || "A research brief on UNI";
      if (next === words) return;
      words = next;
      redraw();
    },
  };
}
