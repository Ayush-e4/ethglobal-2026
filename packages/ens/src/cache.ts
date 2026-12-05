/**
 * A small time-to-live cache for async lookups: concurrent askers share one lookup, and a result
 * is kept for as long as `ttl(result)` says (a failure can be kept for less time, or not at all).
 */
export function ttlCache<V>(ttl: (value: V) => number, now: () => number = Date.now) {
  const done = new Map<string, { at: number; ms: number; value: V }>();
  const flying = new Map<string, Promise<V>>();
  return {
    get(key: string, load: () => Promise<V>): Promise<V> {
      const hit = done.get(key);
      if (hit && now() - hit.at < hit.ms) return Promise.resolve(hit.value);
      const open = flying.get(key);
      if (open) return open;
      const p = load()
        .then((value) => {
          const ms = ttl(value);
          if (ms > 0) done.set(key, { at: now(), ms, value });
          return value;
        })
        .finally(() => flying.delete(key));
      flying.set(key, p);
      return p;
    },
    clear: () => done.clear(),
  };
}
