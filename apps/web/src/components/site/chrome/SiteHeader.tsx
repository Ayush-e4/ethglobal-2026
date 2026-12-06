import Link from "next/link";
import { Brand } from "./Brand";
import { DemoButton } from "./DemoButton";
import { MobileMenu } from "./MobileMenu";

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

/** The public site's header: the name, the way round, and the two ways in. One row at every width. */
export function SiteHeader({ home }: { home?: boolean }) {
  const nav = home ? HOME_NAV : SITE_NAV;
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-ground/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="relative mx-auto flex max-w-[1240px] items-center gap-x-1.5 px-4 py-2.5 sm:gap-x-6 sm:px-6 sm:py-3">
        <Brand />
        <nav aria-label="Main" className="hidden gap-1 text-ink-3 lg:flex">
          {nav.map((n) =>
            n.href.startsWith("#") ? (
              <a key={n.href} href={n.href} className={`${pill} hover:bg-side hover:text-ink`}>
                {n.label}
              </a>
            ) : (
              <Link key={n.href} href={n.href} className={`${pill} hover:bg-side hover:text-ink`}>
                {n.label}
              </Link>
            ),
          )}
        </nav>
        <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
          <Link href="/login" className={`${pill} px-2 text-ink hover:bg-side sm:px-4`}>
            Sign in
          </Link>
          <DemoButton
            className={`${pill} bg-ink px-3.5 text-white sm:px-5 hover:bg-ink-2 disabled:opacity-70`}
            label="Try the demo"
            short="Demo"
          />
          <MobileMenu nav={SITE_NAV} />
        </div>
      </div>
    </header>
  );
}
