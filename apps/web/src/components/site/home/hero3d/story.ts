import gsap from "gsap";
import { Vector3 } from "three";
import type { HeroSignal } from "./bus";
import { hop } from "./motion";
import { CALM, type StoryState } from "./state";
import { STALLS, type World } from "./world";

/**
 * The story the stage tells on its own, about 14 seconds, on a loop: a job arrives, the spirits
 * bid (tags fold out), one is picked, the money drops into the envelope and is sealed, the work
 * gets done, the envelope opens and pays, a little confetti. When someone uses the box, the
 * story steps aside and the spirits answer them instead; a moment after they leave, it resumes.
 */

const DEFAULT_JOB = "A research brief on UNI";
const BID_ORDER = [1, 3, 0, 2];

/** Things already gone (the slip taken, the coin paid) leave quietly instead of flying back. */
function hush(s: StoryState) {
  if (s.take > 0) Object.assign(s, { slip: 0, take: 0 });
  if (s.pay > 0) Object.assign(s, { coin: 0, pay: 0 });
}

const { slip: _s, take: _t, coin: _c, pay: _p, ...SETTLE } = CALM;

function bidAt(s: StoryState, i: number) {
  return s.bids[i] ?? { tag: 0, fwd: 0 };
}

function loop(s: StoryState, w: World) {
  const tl = gsap.timeline({ repeat: -1, repeatDelay: 0.4, paused: true });
  const c = 1;
  tl.to(s, { slip: 1, duration: 1.4, ease: "power2.inOut" }, 0.3);
  tl.to(s, { lookSlip: 1, duration: 0.9, ease: "power2.out" }, 0.7);
  for (const [j, i] of BID_ORDER.entries()) {
    const at = 1.9 + j * 0.42;
    tl.to(bidAt(s, i), { tag: 1, duration: 0.75, ease: "back.out(1.5)" }, at);
    tl.call(() => w.actors[i] && hop(w.actors[i], 0.8), [], at);
  }
  // The pick.
  tl.to(s, { lookSlip: 0.2, lookChosen: 1, duration: 0.8, ease: "power2.inOut" }, 4.0);
  tl.to(s, { pick: 1, duration: 0.7, ease: "power2.out" }, 4.0);
  tl.to(bidAt(s, c), { fwd: 1, duration: 0.9, ease: "back.out(1.3)" }, 4.0);
  tl.call(() => w.actors[c] && hop(w.actors[c], 1.1), [], 4.0);
  tl.to(
    s.bids.filter((_, i) => i !== c),
    { tag: 0, duration: 0.5, ease: "power2.in", stagger: 0.06 },
    4.2,
  );
  tl.to(
    s.bids.filter((_, i) => i !== c),
    { fwd: -0.5, duration: 1.0, ease: "power2.inOut" },
    4.3,
  );
  // Into escrow.
  tl.to(s, { env: 1, duration: 0.8, ease: "back.out(1.4)" }, 4.7);
  tl.to(s, { coin: 1, duration: 1.3, ease: "power1.inOut" }, 5.0);
  tl.to(s, { shut: 1, duration: 0.6, ease: "power2.inOut" }, 6.35);
  tl.to(s, { seal: 1, duration: 0.4, ease: "back.out(3)" }, 6.85);
  // The picked one takes the job and works.
  tl.to(bidAt(s, c), { tag: 0, duration: 0.45, ease: "power2.in" }, 6.6);
  tl.to(s, { take: 1, duration: 0.9, ease: "power2.inOut" }, 6.9);
  tl.to(s, { work: 1, duration: 0.3 }, 7.6);
  tl.to(s, { work: 0, duration: 0.3 }, 9.4);
  // Done: the envelope opens and pays, confetti.
  tl.to(s, { seal: 0, duration: 0.25, ease: "power2.in" }, 9.6);
  tl.to(s, { shut: 0, duration: 0.55, ease: "power2.inOut" }, 9.8);
  tl.to(s, { pay: 1, duration: 1.0, ease: "power2.inOut" }, 10.2);
  tl.call(
    () => {
      const a = w.actors[c];
      if (!a) return;
      hop(a, 1.3);
      w.confetti.burst(new Vector3().copy(a.spirit.root.position).setY(1.0));
    },
    [],
    11.15,
  );
  tl.to(s, { happy: 1, duration: 0.01 }, 11.15);
  // Back to calm.
  tl.to(s, { ...SETTLE, duration: 1.0, ease: "power2.inOut" }, 13.0);
  tl.to(s.bids, { fwd: 0, tag: 0, duration: 1.0, ease: "power2.inOut" }, 13.0);
  tl.set(s, { coin: 0, pay: 0, take: 0, slip: 0 }, 14.1);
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
    to(s.bids, { tag: 0, fwd: 0, duration: 0.5 });
  };

  /** What the spirits do while someone types: look, and bid as the request takes shape. */
  const typed = () => {
    const has = text.trim().length > 0;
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
      to(s.bids, { tag: 0, fwd: 0, duration: 0.9, ease: "power2.inOut" });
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
