"use client";

import gsap from "gsap";
import { useEffect, useRef } from "react";

const still = () =>
  typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A number that counts up to its new value when it changes (and just shows it under reduced motion). */
export function Count({
  value,
  decimals = 0,
  className,
}: {
  value: number;
  decimals?: number;
  className?: string;
}) {
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  useEffect(() => {
    const write = (n: number) => {
      shown.current = n;
      if (el.current)
        el.current.textContent = n.toLocaleString("en-US", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        });
    };
    if (still()) return write(value);
    const t = gsap.to(shown, {
      current: value,
      duration: 1.1,
      ease: "power2.out",
      onUpdate: () => write(shown.current),
    });
    return () => {
      t.kill();
    };
  }, [value, decimals]);
  return (
    <span ref={el} className={className}>
      {value.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}
    </span>
  );
}
