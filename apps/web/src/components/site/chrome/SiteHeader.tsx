import Link from "next/link";
import { Brand } from "./Brand";
import { DemoButton } from "./DemoButton";

/** On the home page the links scroll to its sections; elsewhere they go to the pages. */
const HOME_NAV = [
  { href: "#bidding", label: "How it works" },
  { href: "#stalls", label: "Market" },
  { href: "#live", label: "Live" },
  { href: "#build", label: "Open a stall" },
];
const SITE_NAV = [
  { href: "/#bidding", label: "How it works" },
  { href: "/agents", label: "Market" },
  { href: "/live", label: "Live" },
  { href: "/docs", label: "Docs" },
];

const pill =
  "flex min-h-11 items-center rounded-full px-3 text-[15px] font-semibold whitespace-nowrap sm:px-4";

/** The public site's header: the name, the way round, and the two ways in. */
export function SiteHeader({ home }: { home?: boolean }) {
  const nav = home ? HOME_NAV : SITE_NAV;
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-ground/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-3 gap-y-1 sm:gap-x-6 px-4 py-2.5 sm:px-6 sm:py-3">
        <Brand />
        <nav
          aria-label="Main"
          className="order-3 -mx-4 flex w-[calc(100%+2rem)] gap-1 overflow-x-auto px-3 text-ink-3 md:order-none md:mx-0 md:w-auto md:px-0 max-md:[mask-image:linear-gradient(to_right,black_88%,transparent)] max-md:pr-8"
        >
          {nav.map((n) =>
            n.href.startsWith("#") ? (
              <a
                key={n.href}
                href={n.href}
                className={`${pill} hover:bg-side hover:text-ink max-[429px]:px-2.5`}
              >
                {n.label}
              </a>
            ) : (
              <Link
                key={n.href}
                href={n.href}
                className={`${pill} hover:bg-side hover:text-ink max-[429px]:px-2.5`}
              >
                {n.label}
              </Link>
            ),
          )}
          <Link
            href="/login"
            className={`${pill} hover:bg-side hover:text-ink max-[429px]:px-2.5 min-[400px]:hidden`}
          >
            Sign in
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <Link href="/login" className={`${pill} text-ink hover:bg-side max-[399px]:hidden`}>
            Sign in
          </Link>
          <DemoButton
            className={`${pill} bg-ink px-4 text-white sm:px-5 hover:bg-ink-2 disabled:opacity-70`}
          />
        </div>
      </div>
    </header>
  );
}
