"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState } from "react";

/** Phones and tablets: the site's links behind one 44px button, opening a sheet under the header. */
export function MobileMenu({ nav }: { nav: { href: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const path = usePathname();
  // A new page (or a tap on a link) closes the sheet; so does Escape.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes when the path changes
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={open ? "Close menu" : "Menu"}
        onClick={() => setOpen((o) => !o)}
        className="flex size-11 flex-none items-center justify-center rounded-full text-ink hover:bg-side lg:hidden"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none">
          <path
            d={open ? "M6 6l12 12M18 6 6 18" : "M4 7h16M4 12h16M4 17h16"}
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      </button>
      {open && (
        <nav
          id={id}
          aria-label="Main"
          className="absolute inset-x-0 top-full border-b border-line bg-ground px-4 pt-2 pb-4 shadow-[0_16px_32px_-24px_rgba(26,20,51,0.4)] lg:hidden"
        >
          <ul className="m-0 flex list-none flex-col p-0">
            {nav.map((n) => (
              <li key={n.href}>
                <Link
                  href={n.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-12 items-center rounded-2xl px-3 text-[17px] font-semibold text-ink hover:bg-side"
                >
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </>
  );
}
