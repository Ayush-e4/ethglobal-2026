import { SiteFooter } from "./chrome/SiteFooter";
import { SiteHeader } from "./chrome/SiteHeader";
import { SmoothScroll } from "./motion/SmoothScroll";
import "./site.css";

/** The public site's frame: a header with the way in, the page, and a footer to everything else. */
export function SiteShell({ children, home }: { children: React.ReactNode; home?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col bg-ground text-ink">
      <SmoothScroll />
      <SiteHeader home={home} />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}
