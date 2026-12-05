import { createHash } from "node:crypto";
import type { Supplier } from "@app/agents/kit";
import type { AgentDef, KitQuote } from "./types";

/**
 * Your `run` as the worker's supplier. "Booking" is doing the work: it runs once the undo window
 * has passed and the fee is still held. What you return is kept as the job's result; the
 * delivery on Hedera commits to a hash of the booking id, which is the sha256 of that result,
 * so a buyer can check that what it was given is what you delivered. If `run` throws or takes
 * too long, the worker refunds the fee.
 */
export function kitSupplier(def: AgentDef, timeoutSeconds: number): Supplier<KitQuote> {
  return {
    async book(quote, _guest, _ref, ctx) {
      if (!ctx) throw new Error("no job id");
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = await Promise.race([
        def.run(quote.input, { escrowId: ctx.escrowId }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`took longer than ${timeoutSeconds}s`)),
            timeoutSeconds * 1000,
          );
        }),
      ]).finally(() => clearTimeout(timer));
      const text = String(result);
      const bookingId = `sha256:${createHash("sha256").update(text).digest("hex")}`;
      return { bookingId, confirmation: `Done: ${bookingId.slice(0, 22)}…`, result: text };
    },
    // Nothing was booked at a third party: a cancel after delivery has nothing to undo.
    cancel: async () => undefined,
  };
}
