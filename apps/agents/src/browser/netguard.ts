import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Where Chromium may connect. A hostname that looks public can resolve to anything (an attacker's
 * DNS name pointing at 127.0.0.1, the cloud metadata address or a neighbouring container), so the
 * check is on the addresses a name resolves to, not on its spelling.
 */

/** [network, prefix length] of the IPv4 ranges that are never a public website. */
const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT (Tailscale, some clouds' metadata too)
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, including 169.254.169.254 (cloud metadata)
  ["172.16.0.0", 12], // Docker and most private networks
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and 255.255.255.255
];

function v4ToInt(ip: string): number | null {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (
    ((p[0] as number) * 2 ** 24 +
      (p[1] as number) * 2 ** 16 +
      (p[2] as number) * 256 +
      (p[3] as number)) >>>
    0
  );
}

const inV4 = (n: number, [net, bits]: [string, number]) => {
  const base = v4ToInt(net) as number;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (n & mask) >>> 0 === (base & mask) >>> 0;
};

/** The eight 16-bit groups of an IPv6 address (a trailing dotted IPv4 counts as two groups). */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0] as string; // drop a zone id
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (dotted) {
    const n = v4ToInt(dotted);
    if (n === null) return null;
    s = `${s.slice(0, -dotted.length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail, extra] = s.split("::");
  if (extra !== undefined) return null;
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const fill = s.includes("::") ? 8 - a.length - b.length : 0;
  if (fill < 0 || (!s.includes("::") && a.length !== 8)) return null;
  const g = [...a, ...Array(fill).fill("0"), ...b].map((h) => Number.parseInt(h, 16));
  return g.length === 8 && g.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? g : null;
}

/** True if this address is not a public one (or isn't an address at all): never connect to it. */
export function isPrivateIp(ip: string): boolean {
  const h = ip.replace(/^\[|\]$/g, "");
  const kind = isIP(h.split("%")[0] as string);
  if (kind === 4) {
    const n = v4ToInt(h);
    return n === null || V4_BLOCKED.some((r) => inV4(n, r));
  }
  if (kind !== 6) return true;
  const g = v6Groups(h);
  if (!g) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const v4 = ((g6 << 16) | g7) >>> 0;
  const embedded = () => V4_BLOCKED.some((r) => inV4(v4, r));
  if (g.every((x, i) => x === 0 || i === 7) && g7 <= 1) return true; // :: and ::1
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0))
    return embedded(); // IPv4-mapped (::ffff:a.b.c.d) and the old IPv4-compatible form
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
    return embedded(); // NAT64
  if (g0 === 0x2002) return V4_BLOCKED.some((r) => inV4(((g1 << 16) | g2) >>> 0, r)); // 6to4
  if (g0 === 0x2001 && g1 === 0) return true; // Teredo
  if (g0 === 0x2001 && g1 === 0xdb8) return true; // documentation
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // discard-only
  if ((g0 & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return true; // link-local, site-local
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  return false;
}

type Lookup = (host: string) => Promise<{ address: string }[]>;
const resolveAll: Lookup = (host) => lookup(host, { all: true, verbatim: true });

const TTL_MS = 30_000;
const cache = new Map<string, { ok: boolean; until: number }>();

/**
 * Whether Chromium may connect to this host: an address literal must be public, a name must
 * resolve (A and AAAA) only to public addresses. Anything that fails to resolve is refused. The
 * answer is kept for 30 s, so one page's many requests are one lookup.
 */
export async function hostIsPublic(
  host: string,
  o: { lookup?: Lookup; nowMs?: number } = {},
): Promise<boolean> {
  const h = host
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (isIP(h)) return !isPrivateIp(h);
  const now = o.nowMs ?? Date.now();
  const hit = cache.get(h);
  if (hit && hit.until > now && !o.lookup) return hit.ok;
  const addrs = await (o.lookup ?? resolveAll)(h).catch(() => []);
  const ok = addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  if (!o.lookup) {
    if (cache.size > 2000) cache.clear();
    cache.set(h, { ok, until: now + TTL_MS });
  }
  return ok;
}
