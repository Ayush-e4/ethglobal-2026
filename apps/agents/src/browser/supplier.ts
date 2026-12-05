import type { Supplier } from "../jobs/types";
import type { JsonStore } from "../store";
import type { BrowseQuote, BrowseResult } from "./types";

/**
 * Browse's supplier: "booking" is doing the browsing job. The result is kept per job, so a retry
 * after a hiccup in the payout never runs the browser twice (a form could be submitted twice).
 * A job that didn't finish (handed back at a login, a limit, a "no") fails, and the worker
 * refunds the fee; one that did is delivered, committing to a hash of the result.
 */
export function browseSupplier(d: {
  results: JsonStore<BrowseResult>;
  run: (quote: BrowseQuote, escrowId: string) => Promise<BrowseResult>;
}): Supplier<BrowseQuote> {
  return {
    async book(quote, _guest, _ref, ctx) {
      const id = ctx?.escrowId;
      if (!id) throw new Error("no job id");
      let r = d.results.get(id);
      if (!r) {
        r = await d.run(quote, id).catch(
          (e): BrowseResult => ({
            success: false,
            answer: `It could not run: ${e instanceof Error ? e.message : e}`.slice(0, 300),
            findings: [],
            steps: 0,
            tokens: 0,
            resultHash: "",
          }),
        );
        d.results.set(id, r);
      }
      if (!r.success)
        throw new Error(r.stoppedFor ? `handed back: ${r.stoppedFor.reason}` : r.answer);
      return {
        bookingId: `browse-${r.resultHash.slice(0, 32)}`,
        confirmation: r.answer.slice(0, 280),
        // The answer is the deliverable: shown in the buyer's chat as the agent's own words.
        result: r.answer.slice(0, 1500),
      };
    },
    // Nothing to cancel: the pages were only read (or, with the buyer's yes, a form was sent).
    cancel: async () => undefined,
  };
}
