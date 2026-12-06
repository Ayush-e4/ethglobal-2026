import gsap from "gsap";
import { Vector3 } from "three";
import type { HeroSignal } from "./bus";
import { hop } from "./motion";
import { CALM, type StoryState } from "./state";
import { STALLS, type World } from "./world";

/**
 * The story the stage tells on its own, about 20 seconds, on a loop, one captioned step at a time:
 * a request arrives; the spirits raise signed bids; each one's ENS name is checked against its key
 * (the cheapest fails and steps back); the best valid bid is picked; its coin flies into a new
 * block on Hedera that becomes the escrow contract, with an undo window; the winner works and its
 * delivery's hash lands on-chain; after the review window the contract opens by itself and pays.
 * When someone uses the box, the story steps aside and the spirits answer them instead; a moment
 * after they leave, it resumes.
 */

const DEFAULT_JOB = "A research brief on UNI";
const BID_ORDER = [1, 3, 0, 2];
const CHECK_ORDER = [1, 2, 3, 0];
const WINNER = 1;

/** Things already gone (the request taken, the coin locked or paid) leave quietly instead of flying back. */
function hush(s: StoryState) {
  if (s.take > 0) Object.assign(s, { slip: 0, take: 0 });
  if (s.coin > 0 || s.pay > 0) Object.assign(s, { coin: 0, pay: 0 });
  s.deliver = 0;
  if (s.blocks > 3)
    gsap.to(s, {
      fade: 1,
      duration: 0.5,
      ease: "power2.in",
      overwrite: true,
      onComplete: () => Object.assign(s, { blocks: 3, fade: 0 }),
    });
}

/** What eases back at the end of a loop: the spirits. The chain's things fold away with its blocks. */
const SETTLE = { pick: 0, work: 0, happy: 0, lookSlip: 0, lookChosen: 0, attention: 0 };

function bidAt(s: StoryState, i: number) {
  return s.bids[i] ?? { tag: 0, fwd: 0, name: 0, check: 0 };
}

function loop(s: StoryState, w: World) {
  const tl = gsap.timeline({ repeat: -1, repeatDelay: 0.4, paused: true });
  const c = WINNER;
  const others = s.bids.filter((_, i) => i !== c);
  const caption = (i: number, at: number) =>
    tl.call(
      () => {
        s.caption = i;
      },
      [],
      at,
    );
  const jump = (i: number, k: number, at: number) =>
    tl.call(() => w.actors[i] && hop(w.actors[i], k), [], at);

  // 1. The request arrives.
  caption(0, 0.2);
  tl.to(s, { slip: 1, duration: 1.4, ease: "power2.inOut" }, 0.3);
  tl.to(s, { lookSlip: 1, duration: 0.9, ease: "power2.out" }, 0.7);
  // 2. Signed bids, one after another.
  caption(1, 2.0);
  for (const [j, i] of BID_ORDER.entries()) {
    const at = 2.2 + j * 0.42;
    tl.to(bidAt(s, i), { tag: 1, duration: 0.75, ease: "back.out(1.5)" }, at);
    jump(i, 0.8, at);
  }
  // 3. The name check: tags pop up, then flip to their result; the mismatch steps back.
  caption(2, 4.4);
  tl.to(s.bids, { name: 1, duration: 0.6, ease: "back.out(1.6)", stagger: 0.08 }, 4.5);
  tl.to(s, { lookSlip: 0.3, duration: 0.8, ease: "power2.inOut" }, 4.5);
  for (const [j, i] of CHECK_ORDER.entries())
    tl.to(bidAt(s, i), { check: 1, duration: 0.5, ease: "power2.inOut" }, 5.2 + j * 0.36);
  tl.to(bidAt(s, 0), { tag: 0, duration: 0.5, ease: "power2.in" }, 6.75);
  tl.to(bidAt(s, 0), { fwd: -0.75, duration: 1.0, ease: "power2.inOut" }, 6.75);
  // The pick: the best valid bid.
  tl.to(s, { lookSlip: 0.2, lookChosen: 1, duration: 0.8, ease: "power2.inOut" }, 7.4);
  tl.to(s, { pick: 1, duration: 0.7, ease: "power2.out" }, 7.4);
  tl.to(bidAt(s, c), { fwd: 1, duration: 0.9, ease: "back.out(1.3)" }, 7.4);
  jump(c, 1.1, 7.4);
  tl.to(others, { tag: 0, duration: 0.5, ease: "power2.in", stagger: 0.06 }, 7.6);
  tl.to([bidAt(s, 2), bidAt(s, 3)], { fwd: -0.4, duration: 1.0, ease: "power2.inOut" }, 7.7);
  tl.to(s.bids, { name: 0, duration: 0.45, ease: "power2.in", stagger: 0.05 }, 7.9);
  // 4. Escrow on Hedera: a new block drops in, the coin flies into it, it locks.
  caption(3, 8.5);
  tl.set(s, { blocks: 4 }, 8.5);
  tl.to(s, { pick: 0, duration: 0.5, ease: "power2.in" }, 8.6);
  tl.to(s, { coin: 1, duration: 1.0, ease: "none" }, 9.0);
  tl.to(s, { lock: 1, duration: 0.6, ease: "power2.out" }, 9.95);
  tl.to(s, { undo: 1, duration: 2.2, ease: "none" }, 10.4);
  // The job is sealed to the winner, and it gets to work.
  tl.to(bidAt(s, c), { tag: 0, duration: 0.45, ease: "power2.in" }, 10.4);
  tl.to(s, { take: 1, duration: 0.9, ease: "power2.inOut" }, 10.7);
  tl.to(s, { work: 1, duration: 0.3 }, 11.6);
  tl.to(s, { work: 0, duration: 0.3 }, 13.2);
  // 5. Delivered: its hash lands on the chain as a new block.
  caption(4, 13.0);
  tl.to(s, { deliver: 1, duration: 0.8, ease: "none" }, 13.4);
  tl.set(s, { blocks: 5 }, 14.2);
  caption(5, 14.9);
  tl.to(s, { review: 1, duration: 2.0, ease: "none" }, 15.0);
  // 6. Paid by the contract: it opens by itself, the coin goes to the winner, a block appends.
  caption(6, 17.1);
  tl.to(s, { open: 1, duration: 0.55, ease: "back.out(1.6)" }, 17.1);
  tl.to(s, { pay: 1, duration: 0.95, ease: "none" }, 17.45);
  tl.call(
    () => {
      const a = w.actors[c];
      if (!a) return;
      hop(a, 1.3);
      w.confetti.burst(new Vector3().copy(a.spirit.root.position).setY(1.0));
    },
    [],
    18.4,
  );
  tl.to(s, { happy: 1, duration: 0.01 }, 18.4);
  tl.set(s, { blocks: 6 }, 18.5);
  // Back to calm.
  caption(-1, 20.4);
  tl.to(s, { ...SETTLE, duration: 1.0, ease: "power2.inOut" }, 20.4);
  tl.to(s.bids, { fwd: 0, tag: 0, name: 0, duration: 1.0, ease: "power2.inOut" }, 20.4);
  tl.to(s, { fade: 1, duration: 0.8, ease: "power2.in" }, 20.4);
  tl.to(s, { slip: 0, duration: 0.01 }, 21.4);
  tl.set(
    s,
    {
      coin: 0,
      pay: 0,
      take: 0,
      deliver: 0,
      lock: 0,
      undo: 0,
      review: 0,
      open: 0,
      blocks: 3,
      fade: 0,
    },
    21.5,
  );
  tl.set(s.bids, { check: 0 }, 21.5);
  return tl;
}

export function makeStory(s: StoryState, w: World) {
  const tl = loop(s, w);
  let focused = false;
  let text = "";
  let hovering = -1;
  let live = false;
  let resume: gsap.core.Tween | null = null;
  let restart: gsap.core.Tween | null = null;
  let lastHop = 0;

  const to = (target: object, vars: gsap.TweenVars) =>
    gsap.to(target, { duration: 0.7, ease: "power2.out", overwrite: "auto", ...vars });

  /** Leave the loop: everything eases back to calm, then answers the visitor. */
  const engage = () => {
    resume?.kill();
    restart?.kill();
    resume = null;
    if (live) return;
    live = true;
    tl.pause();
    hush(s);
    to(s, { ...CALM, duration: 0.5 });
    to(s.bids, { tag: 0, fwd: 0, name: 0, check: 0, duration: 0.5 });
  };

  /** What the spirits do while someone types: look, and bid as the request takes shape. */
  const typed = () => {
    const has = text.trim().length > 0;
    s.caption = has ? 0 : -1;
    if (has) w.setSlipText(text);
    to(s, {
      slip: has ? 1 : 0,
      lookSlip: has ? 0.75 : 0,
      attention: focused ? (has ? 0.3 : 1) : 0,
    });
    const open = has ? Math.min(4, 1 + Math.floor(text.trim().length / 6)) : 0;
    for (const [j, i] of BID_ORDER.entries()) to(bidAt(s, i), { tag: j < open ? 1 : 0, fwd: 0 });
    to(s, { pick: 0, lookChosen: 0 });
  };

  const maybeResume = () => {
    if (focused || hovering >= 0 || resume) return;
    resume = gsap.delayedCall(2.6, () => {
      resume = null;
      hush(s);
      to(s, { ...CALM, duration: 0.9, ease: "power2.inOut" });
      to(s.bids, { tag: 0, fwd: 0, name: 0, check: 0, duration: 0.9, ease: "power2.inOut" });
      s.caption = -1;
      restart = gsap.delayedCall(1.0, () => {
        if (focused || hovering >= 0) return;
        live = false;
        s.chosen = 1;
        w.setSlipText(DEFAULT_JOB);
        tl.restart();
      });
    });
  };

  const signal = (sig: HeroSignal) => {
    if (sig.kind === "focus") {
      focused = true;
      engage();
      typed();
    } else if (sig.kind === "blur") {
      focused = false;
      if (hovering < 0) to(s, { attention: 0 });
      maybeResume();
    } else if (sig.kind === "type") {
      engage();
      text = sig.text;
      const now = performance.now();
      const a = w.actors[Math.floor(Math.random() * w.actors.length)];
      if (a && now - lastHop > 140 && text) {
        hop(a, 0.55);
        lastHop = now;
      }
      if (hovering < 0) typed();
    } else if (sig.kind === "hover") {
      engage();
      hovering = Math.max(
        0,
        STALLS.findIndex((x) => x.tone === sig.tone),
      );
      s.chosen = hovering;
      s.caption = 1;
      w.setSlipText(sig.label);
      to(s, { slip: 1, lookSlip: 0.35, lookChosen: 0.65, pick: 0.7, attention: 0 });
      for (const [i, b] of s.bids.entries())
        to(b, { tag: i === hovering ? 1 : 0, fwd: i === hovering ? 0.8 : 0 });
      const a = w.actors[hovering];
      if (a) hop(a, 0.9);
    } else if (sig.kind === "leave") {
      hovering = -1;
      if (focused) typed();
      else {
        s.caption = -1;
        to(s, { ...CALM });
        to(s.bids, { tag: 0, fwd: 0 });
      }
      maybeResume();
    }
  };

  return {
    start: () => tl.play(0),
    signal,
    pause: () => tl.pause(),
    play: () => !live && tl.resume(),
    dispose() {
      resume?.kill();
      restart?.kill();
      tl.kill();
      gsap.killTweensOf([s, ...s.bids]);
    },
  };
}

export type Story = ReturnType<typeof makeStory>;
