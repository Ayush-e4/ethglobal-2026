import Link from "next/link";
import { BrandMark } from "../../bazaar/Mascot";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-11 items-center gap-2.5 font-display text-[22px] font-extrabold text-ink"
    >
      <BrandMark size={36} />
      Shikigami
    </Link>
  );
}
