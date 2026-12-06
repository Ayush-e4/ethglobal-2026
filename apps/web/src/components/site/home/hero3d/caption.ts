import { type PerspectiveCamera, Vector3 } from "three";

/**
 * One short label at a time, always in the same place above the stage: a step number, a few large
 * words, a line under them, and six dots for where this step sits in the flow. It's ordinary page text laid over the canvas
 * (crisp at any size, in the site's fonts), decorative like the canvas, and it fades between steps.
 */

export interface Caption {
  n: number;
  title: string;
  sub: string;
}

/** Steps in the flow, for the dots. */
const STEPS = 6;

export const CAPTIONS: Caption[] = [
  { n: 1, title: "Request", sub: "Posted to every agent, up to 0.02 USDC" },
  { n: 2, title: "Signed bids", sub: "Each price signed by the agent's key" },
  { n: 3, title: "Name check", sub: "Its ENS name must match that key" },
  { n: 4, title: "Escrow on Hedera", sub: "0.0137 USDC locked · undo within 60 s" },
  { n: 5, title: "Delivered", sub: "The result's hash, recorded on-chain" },
  { n: 5, title: "Review", sub: "Your window to check the work" },
  { n: 6, title: "Paid by the contract", sub: "Released on schedule (HIP-1215)" },
];

const TOP = new Vector3(0, 2.3, -0.6);
/** Phones: a touch lower, the scene is framed looser. */
const TOP_NARROW = new Vector3(0, 2.05, -0.6);
const p = new Vector3();

export function makeCaption(section: HTMLElement) {
  const box = document.createElement("div");
  box.className = "hero-caption";
  box.setAttribute("aria-hidden", "true");
  const card = document.createElement("div");
  card.className = "hero-caption-card";
  box.append(card);
  section.append(box);
  let shown = -1;
  /** Where it's pinned: the last caption shown, so one fading out stays put. */
  let pinned = -1;
  let swap = 0;

  const fill = (i: number) => {
    const c = CAPTIONS[i];
    card.replaceChildren();
    if (!c) return;
    const n = document.createElement("span");
    n.className = "hero-caption-n";
    n.textContent = String(c.n);
    const words = document.createElement("span");
    words.className = "hero-caption-words";
    const title = document.createElement("strong");
    title.textContent = c.title;
    const sub = document.createElement("span");
    sub.textContent = c.sub;
    words.append(title, sub);
    const dots = document.createElement("span");
    dots.className = "hero-caption-dots";
    for (let k = 1; k <= STEPS; k++) {
      const d = document.createElement("i");
      if (k < c.n) d.dataset.done = "";
      if (k === c.n) d.dataset.now = "";
      dots.append(d);
    }
    card.append(n, words, dots);
  };

  return {
    /** Show caption i (or none, for -1): the old one fades out, then the new one in. */
    set(i: number) {
      if (i === shown) return;
      shown = i;
      card.dataset.out = "";
      window.clearTimeout(swap);
      swap = window.setTimeout(() => {
        if (i < 0) return;
        fill(i);
        pinned = i;
        delete card.dataset.out;
      }, 260);
    },
    /**
     * Pin it above the stage: project the anchor (lifted with the stage) through the
     * camera onto the canvas, which sits at (left, top) in the section and is w × h.
     */
    place(
      camera: PerspectiveCamera,
      stageY: number,
      rect: { left: number; top: number; w: number; h: number },
      fade: number,
      narrow: boolean,
    ) {
      const c = CAPTIONS[pinned];
      if (!c) {
        box.style.opacity = "0";
        return;
      }
      const anchor = narrow ? TOP_NARROW : TOP;
      p.copy(anchor).setY(anchor.y + stageY);
      p.project(camera);
      const x = rect.left + ((p.x + 1) / 2) * rect.w;
      const y = rect.top + ((1 - p.y) / 2) * rect.h;
      box.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
      box.style.opacity = fade.toFixed(3);
    },
    dispose() {
      window.clearTimeout(swap);
      box.remove();
    },
  };
}
