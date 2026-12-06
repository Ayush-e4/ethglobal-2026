import { InAppBack } from "../InAppBack";
import { SiteFooter } from "../site/chrome/SiteFooter";
import { SiteHeader } from "../site/chrome/SiteHeader";

/** A public market page's frame: the site's header and footer, a Back when reached from the app. */
export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-side text-ink">
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-[1240px] flex-1 flex-col items-center gap-8 px-4 pt-6 pb-16 sm:px-6 sm:pt-10">
        <div className="flex w-full empty:hidden">
          <InAppBack />
        </div>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
