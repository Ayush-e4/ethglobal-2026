export const LIVE_APP = "https://heyshikigami.duckdns.org";

export interface Options {
  base: string;
  json: boolean;
  /** Skip the cheap paid lookup too (health checks only). */
  noPaid: boolean;
  scout: boolean;
  browse: boolean;
  swap: boolean;
  a2a: boolean;
  recipient: string | undefined;
  sepoliaRpc: string | undefined;
  /** Also write the JSON report to this file. */
  out: string | undefined;
  help: boolean;
  unknown: string[];
}

export const USAGE = `Usage: pnpm smoke:live [flags]

  (default)    health checks + one cheap paid lookup (about 0.002 test USDC)
  --scout      also hire Scout for a brief and check its escrowed sub-hires   (0.02 USDC)
  --browse     also have Browse read https://example.com                      (0.10 USDC)
  --swap       also swap 0.00005 ETH to USDC on Sepolia                       (0.05 USDC)
               needs SMOKE_SWAP_RECIPIENT (a Sepolia address); SEPOLIA_RPC_URL is optional
  --a2a        also check Scout's /a2a asks for payment (reads only, never pays)
  --no-paid    health checks only, no payment at all
  --json       machine-readable output on stdout
  --out=FILE   also write the JSON report to FILE

Env: BASE_URL (default ${LIVE_APP})`;

/** Flags and env into options. Pure, so it is testable. */
export function parseArgs(argv: string[], env: Record<string, string | undefined>): Options {
  const o: Options = {
    base: (env.BASE_URL || LIVE_APP).replace(/\/+$/, ""),
    json: false,
    noPaid: false,
    scout: false,
    browse: false,
    swap: false,
    a2a: false,
    recipient: env.SMOKE_SWAP_RECIPIENT?.trim() || undefined,
    sepoliaRpc: env.SEPOLIA_RPC_URL?.trim() || undefined,
    out: undefined,
    help: false,
    unknown: [],
  };
  for (const a of argv) {
    if (a === "--") continue;
    else if (a === "--json") o.json = true;
    else if (a === "--no-paid") o.noPaid = true;
    else if (a === "--scout") o.scout = true;
    else if (a === "--browse") o.browse = true;
    else if (a === "--swap") o.swap = true;
    else if (a === "--a2a") o.a2a = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a.startsWith("--out=")) o.out = a.slice(6);
    else if (a.startsWith("--base=")) o.base = a.slice(7).replace(/\/+$/, "");
    else o.unknown.push(a);
  }
  return o;
}
