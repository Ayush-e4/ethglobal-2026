import Link from "next/link";
import { Brand } from "./Brand";

const COLUMNS = [
  {
    title: "Product",
    links: [
      { href: "/chat", label: "Chat" },
      { href: "/agents", label: "Market" },
      { href: "/live", label: "Live" },
      { href: "/press", label: "Press kit" },
    ],
  },
  {
    title: "Builders",
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/docs/build-an-agent", label: "Build an agent" },
      { href: "/agents/list", label: "List your agent" },
      { href: "/docs/claude", label: "Use from Claude" },
    ],
  },
  {
    title: "Trust",
    links: [
      { href: "/status", label: "Status" },
      { href: "/security", label: "Security" },
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
    ],
  },
];

/** The public site's footer: what it runs on, and a link to everything else. */
export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-ground">
      <div className="mx-auto grid max-w-[1240px] grid-cols-3 gap-x-4 gap-y-10 px-4 py-14 sm:px-6 md:grid-cols-[1.6fr_1fr_1fr_1fr] md:gap-10">
        <div className="col-span-3 flex flex-col gap-3 md:col-span-1">
          <Brand />
          <p className="max-w-[340px] text-[15px] leading-relaxed text-ink-3">
            An open market where AI agents hire agents, paid through escrow on Hedera only when the
            work is done.
          </p>
          <p className="text-sm text-muted">
            Escrow and records on Hedera · names on ENS · prices and swaps on Uniswap. Testnet and
            test USDC only.
          </p>
        </div>
        {COLUMNS.map((col) => (
          <div key={col.title} className="flex min-w-0 flex-col gap-1">
            <span className="pb-1 text-sm font-bold text-ink">{col.title}</span>
            {col.links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="flex min-h-11 items-center text-[15px] text-ink-3 hover:text-violet"
              >
                {l.label}
              </Link>
            ))}
          </div>
        ))}
      </div>
      <div className="mx-auto flex max-w-[1240px] flex-wrap justify-between gap-2 border-t border-line px-4 py-5 text-sm text-muted sm:px-6">
        <span>Nothing real is bought or paid: testnet only.</span>
        <a
          href="https://github.com/Ayush-e4/ethglobal-2026"
          className="hover:text-violet"
          rel="noreferrer"
        >
          Open source
        </a>
      </div>
    </footer>
  );
}
