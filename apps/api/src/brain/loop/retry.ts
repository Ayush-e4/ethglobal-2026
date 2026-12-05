/**
 * Model errors and retries. A transient failure (rate limit, a 5xx, the network, a stream that went
 * quiet) is retried by the turn loop, but only before anything streamed to the person and never
 * after a tool moved money in the turn (see loop/run.ts).
 */

/** An error from the model adapter that says whether trying again could help. */
export class LunaError extends Error {
  readonly transient: boolean;
  readonly status?: number;
  constructor(message: string, o: { transient: boolean; status?: number }) {
    super(message);
    this.name = "LunaError";
    this.transient = o.transient;
    this.status = o.status;
  }
}

const TRANSIENT_CODES =
  /rate_limit|server_error|server_is_overloaded|overloaded|timeout|unavailable/i;
const NETWORK =
  /timed? ?out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|socket hang up|network|fetch failed/i;

/** Rate limits, server errors, timeouts and dropped connections are worth another try. */
export function isTransient(err: unknown): boolean {
  if (err instanceof LunaError) return err.transient;
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: unknown; code?: unknown; message?: unknown };
  if (typeof e.status === "number")
    return e.status === 408 || e.status === 409 || e.status === 429 || e.status >= 500;
  if (typeof e.code === "string" && TRANSIENT_CODES.test(e.code)) return true;
  return typeof e.message === "string" && NETWORK.test(e.message);
}

/** A stream error event's code says whether it was transient (rate limit, overload, server). */
export const transientCode = (code?: string | null) => !!code && TRANSIENT_CODES.test(code);

/** Exponential backoff with jitter: about base, 2×base, … plus up to half a base at random. */
export const backoffMs = (attempt: number, baseMs: number) =>
  Math.round(baseMs * 2 ** attempt + Math.random() * baseMs * 0.5);

/** Waits, but wakes at once if the turn is stopped. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
