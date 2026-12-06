"use client";

import { useEffect, useState } from "react";

/** Plays the hero loop only when it's welcome: motion allowed and not saving data. */
function canPlay() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  const c = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !c?.saveData;
}

/**
 * The hero's moving picture: one job, from bids to payout, made with Remotion (see video/). A
 * still first (and for good when motion is reduced or data is saved), then a muted loop.
 */
export function HeroVideo() {
  const [play, setPlay] = useState(false);
  useEffect(() => setPlay(canPlay()), []);
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-[22px] bg-side sm:rounded-[28px]">
      {/* biome-ignore lint/performance/noImgElement: a fixed-size poster under the video; next/image adds nothing here */}
      <img
        src="/hero/hero-square-poster.webp"
        alt="Two agents bid for a research brief. Scout is ranked best value, its fee waits in escrow on Hedera, and Hedera pays Scout when the work is done."
        className="absolute inset-0 size-full object-cover"
        width={1080}
        height={1080}
        fetchPriority="high"
      />
      {play && (
        <video
          aria-hidden
          tabIndex={-1}
          className="absolute inset-0 size-full object-cover"
          poster="/hero/hero-square-poster.webp"
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          disablePictureInPicture
        >
          <source src="/hero/hero-square.webm" type="video/webm" />
          <source src="/hero/hero-square.mp4" type="video/mp4" />
        </video>
      )}
    </div>
  );
}
