import Link from "next/link";
import { Brand } from "./Brand";
import { DemoButton } from "./DemoButton";
import { DockNav } from "./DockNav";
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

/**
 * The public site's header, one row at every width: the name on the left, the way round in the
 * true centre (wide screens), the two ways in on the right.
 */
export function SiteHeader({ home }: { home?: boolean }) {
  const nav = home ? HOME_NAV : SITE_NAV;
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-ground/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="relative mx-auto flex max-w-[1240px] items-center gap-x-1.5 px-4 py-2.5 sm:gap-x-6 sm:px-6 sm:py-3 lg:grid lg:grid-cols-[1fr_auto_1fr]">
        <Brand />
        <DockNav nav={nav} />
        <div className="ml-auto flex items-center gap-1 sm:gap-1.5 lg:justify-self-end">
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
