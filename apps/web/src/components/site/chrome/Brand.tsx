import Link from "next/link";
import { BrandMark } from "../../bazaar/Mascot";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-11 flex-none items-center gap-2 justify-self-start font-display text-[20px] font-extrabold text-ink sm:gap-2.5 sm:text-[22px]"
    >
      <BrandMark size={34} />
      Shikigami
    </Link>
  );
}
