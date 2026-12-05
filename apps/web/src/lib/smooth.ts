/**
 * Streaming without jank: events are buffered and handed to React once per animation frame (one
 * render a frame however fast they come), and a reply's text is revealed at an even pace that
 * catches up with what has arrived instead of jumping a chunk at a time.
 */

type Schedule = (run: () => void) => () => void;

const onFrame: Schedule = (run) => {
  if (typeof requestAnimationFrame === "undefined") {
    const t = setTimeout(run, 16);
    return () => clearTimeout(t);
  }
  const id = requestAnimationFrame(run);
  // A hidden tab gets no frames: a timer makes sure the work still lands (the phone was locked).
  const t = setTimeout(run, 250);
  return () => {
    cancelAnimationFrame(id);
    clearTimeout(t);
  };
};

export interface Batcher<T> {
  push: (item: T) => void;
  flush: () => void; // now, e.g. before anything that must come after what's buffered
  dispose: () => void;
}

/** Collects items and calls `deliver` with all of them at the next frame (in order). */
export function frameBatcher<T>(deliver: (items: T[]) => void, schedule = onFrame): Batcher<T> {
  let queue: T[] = [];
  let cancel: (() => void) | null = null;
  const run = () => {
    cancel?.();
    cancel = null;
    if (!queue.length) return;
    const items = queue;
    queue = [];
    deliver(items);
  };
  return {
    push(item) {
      queue.push(item);
      if (!cancel) cancel = schedule(run);
    },
    flush: run,
    dispose() {
      cancel?.();
      cancel = null;
      queue = [];
    },
  };
}

/**
 * How many characters to show after `dt` ms, given `shown` are showing and `total` have arrived.
 * It closes most of the gap in about a fifth of a second (a big chunk glides in quickly, a slow
 * stream trickles), never less than ~70 characters a second, and never past what has arrived.
 */
export function revealStep(shown: number, total: number, dt: number): number {
  if (shown >= total) return total;
  const gap = total - shown;
  const step = Math.max(Math.ceil((gap * Math.min(dt, 100)) / 200), Math.ceil(dt * 0.07), 1);
  return Math.min(total, shown + step);
}

/** Don't end a reveal mid-word when a word is about to land: back up to the last space. */
export function revealCut(text: string, n: number): string {
  if (n >= text.length) return text;
  const cut = text.slice(0, n);
  const space = cut.lastIndexOf(" ");
  return space > n - 12 && space > 0 ? cut.slice(0, space + 1) : cut;
}
