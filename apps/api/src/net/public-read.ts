import type { MiddlewareHandler } from "hono";
import { clientIp, rateLimit } from "../auth/rate-limit";

export interface PublicReadOptions {
  max?: number; // reads per address in `windowMs` (default 30 a minute)
  windowMs?: number;
  cacheMs?: number; // how long a good answer is reused (default 10 s)
  now?: () => number;
}

/**
 * For public GETs that cost the chain's RPC a read or two each: a short cache of good answers
 * (the same path within a few seconds is served from memory, and costs the visitor nothing), and
 * a small limit per visitor address on what does reach the chain. Errors are never cached.
 */
export function publicRead(o: PublicReadOptions = {}): MiddlewareHandler {
  const now = o.now ?? Date.now;
  const cacheMs = o.cacheMs ?? 10_000;
  const allowed = rateLimit(o.max ?? 30, o.windowMs ?? 60_000, now);
  const cache = new Map<string, { at: number; body: string }>();
  return async (c, next) => {
    const key = new URL(c.req.url).pathname.toLowerCase();
    const hit = cache.get(key);
    if (hit && now() - hit.at < cacheMs)
      return c.body(hit.body, 200, { "content-type": "application/json", "x-cache": "hit" });
    if (!allowed(clientIp((h) => c.req.header(h)) ?? "local"))
      return c.json({ error: "slow_down", message: "Too many reads. Try again in a minute." }, 429);
    await next();
    if (c.res.status !== 200) return;
    cache.set(key, { at: now(), body: await c.res.clone().text() });
    if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  };
}
