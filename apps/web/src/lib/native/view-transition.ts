/**
 * View Transitions that can never break rendering. The browser aborts a transition when the page
 * is hidden (a background tab) with "InvalidStateError: Transition was aborted because of invalid
 * state", and React's own <ViewTransition> goes through the same `document.startViewTransition`.
 * So we wrap it once: when the page is hidden (or the API is missing) the update just runs with no
 * animation, and every promise of a real transition gets a catch so an abort is never uncaught.
 */

type Update = (() => void | Promise<void>) | { update?: (() => void | Promise<void>) | null };
type Starter = (this: Document, arg?: Update) => ViewTransition;

const noop = () => {};

const updateOf = (arg?: Update) => (typeof arg === "function" ? arg : arg?.update);

/** What a skipped transition looks like to the caller: everything is already finished. */
function skipped(doc: Document, arg?: Update): ViewTransition {
  const run = updateOf(arg);
  const done = Promise.resolve()
    .then(() => run?.call(doc))
    .then(noop);
  return {
    ready: done,
    finished: done,
    updateCallbackDone: done,
    skipTransition: noop,
    types: new Set<string>(),
  } as unknown as ViewTransition;
}

/** Build the guarded `startViewTransition` around the browser's own (which may be absent). */
export function guardStart(doc: Document, original?: Starter): Starter {
  return function guarded(this: Document, arg?: Update) {
    if (!original || doc.visibilityState !== "visible") return skipped(doc, arg);
    const t = original.call(doc, arg);
    // Handled here, so an aborted transition is not an uncaught rejection. Callers who await
    // them still see the rejection.
    t.ready.catch(noop);
    t.finished.catch(noop);
    t.updateCallbackDone.catch(noop);
    return t;
  };
}

/** Install the guard on `document` (once). Safe to call on the server: it does nothing there. */
export function installSafeViewTransitions() {
  if (typeof document === "undefined") return;
  const doc = document as Document & { __safeVT?: boolean; startViewTransition?: Starter };
  if (doc.__safeVT) return;
  doc.__safeVT = true;
  if (typeof doc.startViewTransition !== "function") return; // unsupported: nothing calls it
  doc.startViewTransition = guardStart(doc, doc.startViewTransition.bind(doc) as Starter);
}
