import "@/components/bazaar/bazaar.css";
import { AppShell } from "@/components/shell/AppShell";
import { TimezoneSync } from "@/components/shell/TimezoneSync";
import { SessionProvider } from "@/lib/session";

/** Everything behind sign-in: the sidebar beside the page (a drawer on phones). */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <SessionProvider>
      <TimezoneSync />
      <AppShell>{children}</AppShell>
    </SessionProvider>
  );
}
