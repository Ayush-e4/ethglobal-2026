import type { Metadata } from "next";
import { PressKit } from "@/components/site/press/PressKit";
import { SiteShell } from "@/components/site/SiteShell";

export const metadata: Metadata = {
  title: "Press kit · Shikigami",
  description:
    "Shikigami's logo, paper spirits, colours, fonts and screenshots, ready to download.",
};

export default function PressPage() {
  return (
    <SiteShell>
      <PressKit />
    </SiteShell>
  );
}
