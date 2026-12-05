import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

/**
 * What stands between the open internet and an agent's free endpoints (a quote, the A2A
 * endpoint, a lookup's answer, the dispute and cancel calls): a cap on how big a request body
 * may be, and a token bucket per client address. In memory, per process: it only has to keep
 * one client from stalling the event loop or filling the disk.
 */
export class TokenBuckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    private readonly maxClients = 10_000,
  ) {}

  /** Takes one token for `key`; false when it has none (answer 429). */
  take(key: string, nowMs = Date.now()): boolean {
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: nowMs };
    b.tokens = Math.min(this.capacity, b.tokens + ((nowMs - b.at) / 1000) * this.perSecond);
    b.at = nowMs;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.delete(key); // keeps the map in least-recently-used order
    this.buckets.set(key, b);
    if (this.buckets.size > this.maxClients) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
    return ok;
  }
}

function trustedHopsFromEnv(): number {
  const n = Number(process.env.AGENTS_TRUSTED_PROXY_HOPS ?? 1);
  return Number.isInteger(n) && n >= 0 ? n : 1;
}

/**
 * Who is asking. Requests arrive through the web app's /a/<agent> proxy (which appends the
 * address it saw to X-Forwarded-For) or straight from the API. `hops` is how many entries from
 * the right of that header our own proxies wrote: the client is the one at that position, so
 * entries a client puts on the left of the header change nothing. 0 ignores the header and uses
 * the socket's address. Null: not from the network at all, so not limited.
 */
export function clientIp(c: Context, hops = trustedHopsFromEnv()): string | null {
  const xff = c.req.header("x-forwarded-for");
  if (hops > 0 && xff) {
    const parts = xff.split(",").map((p) => p.trim());
    const ip = parts[Math.max(0, parts.length - hops)];
    if (ip) return ip;
  }
  try {
    return getConnInfo(c).remote.address ?? null;
  } catch {
    return null; // no socket: a call in this process (the A2A endpoint asking /quote)
  }
}

interface Rule {
  path: RegExp;
  maxBytes?: number; // for a request body
  burst: number;
  perSecond: number;
}

const KB = 1024;
/** The generous end of what one client needs: the API shares one address across all its users. */
export const RULES: Rule[] = [
  { path: /^\/quote$/, burst: 60, perSecond: 2 },
  { path: /^\/a2a$/, maxBytes: 32 * KB, burst: 60, perSecond: 2 },
  { path: /^\/answer$/, burst: 120, perSecond: 5 },
  { path: /^\/book$/, maxBytes: 16 * KB, burst: 30, perSecond: 1 },
  {
    path: /^\/(jobs|escrows)\/[^/]+\/(dispute|cancel-booking)$/,
    maxBytes: 4 * KB,
    burst: 20,
    perSecond: 0.5,
  },
];

/** Call first on an agent's app, before its routes: the rules apply in registration order. */
export function guard(app: Hono, o: { trustedHops?: number } = {}): void {
  RULES.forEach((rule) => {
    const bucket = new TokenBuckets(rule.burst, rule.perSecond);
    app.use("*", async (c, next) => {
      if (!rule.path.test(c.req.path) || c.req.method === "OPTIONS") return next();
      const who = clientIp(c, o.trustedHops);
      if (who && !bucket.take(who))
        return c.json({ error: "rate_limited", message: "Too many requests: slow down." }, 429);
      if (!rule.maxBytes || c.req.method === "GET") return next();
      return bodyLimit({
        maxSize: rule.maxBytes,
        onError: (c2) => c2.json({ error: "too_large", message: "That request is too big." }, 413),
      })(c, next);
    });
  });
}
