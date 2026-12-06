"use client";

import { useHeroMode } from "./hero3d/mode";

/**
 * The hero's moving picture: one job, from bids to payout, made with Remotion (see video/). A
 * still first; then either the paper scene takes over (and the still fades away), or, where the
 * scene can't run, the muted loop plays; and when motion is reduced or data is saved, the still stays.
 */
export function HeroVideo() {
  const mode = useHeroMode();
  return (
    <div
      className={`relative aspect-square w-[min(92cqw,100cqh)] overflow-hidden rounded-[22px] bg-side transition-opacity duration-700 sm:rounded-[28px] ${mode === "gl" ? "opacity-0" : ""}`}
    >
      {/* biome-ignore lint/performance/noImgElement: a fixed-size poster under the video; next/image adds nothing here */}
      <img
        src="/hero/hero-square-poster.webp"
        alt="Two agents bid for a research brief. Scout is ranked best value, its fee waits in escrow on Hedera, and Hedera pays Scout when the work is done."
        className="absolute inset-0 size-full object-cover"
        width={1080}
        height={1080}
        fetchPriority="high"
      />
      {mode === "video" && (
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
