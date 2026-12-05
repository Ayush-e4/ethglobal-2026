import type { MandateClient } from "@app/mandates";
import { aadFor, sealJson } from "@app/seal";
import { parseUsdc } from "@app/shared";
import { MandateServerScheme, NETWORK } from "@app/x402";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import type { Context, Hono } from "hono";
import type { Hex } from "viem";
import { z } from "zod";
import { escrowIdFromHeader } from "../escrow-id";
import { REPLY_KEY } from "../sealing";
import type { JsonStore } from "../store";
import { newReadToken, publicStatus, readAllowed } from "./read-token";
import { termsProblem } from "./terms";
import type { Guest, PaidJob, QuoteBase, WatchBase } from "./types";
import type { JobWorker } from "./worker";

/** Test travellers only. */
const GuestBody = z.object({
  firstName: z.string().min(1).max(40),
  lastName: z.string().min(1).max(40),
  email: z.email(),
  phone: z.string().min(5).max(20),
  bornOn: z.iso.date().optional(),
  gender: z.enum(["f", "m"]).optional(),
});
// The guest comes in the clear, or inside `sealed` (sealed-http.ts opens it). `replyTo` is the
// buyer's public sealing key: the job's result is sealed to it (docs/sealed-jobs.md).
const BookBody = z.object({
  quote: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  guest: GuestBody.optional(),
  sealed: z.unknown().optional(),
  replyTo: z.string().regex(REPLY_KEY).optional(),
});
type Book = { quote: string; guest: z.infer<typeof GuestBody>; replyTo?: string };

/** The booking request, from the sealed envelope (already opened) or the plain body. */
function readBook(c: Context, raw: unknown): Book | null {
  const b = BookBody.safeParse(raw);
  if (!b.success) return null;
  const s = c.get("sealed");
  const guest = GuestBody.safeParse(b.data.sealed !== undefined ? s?.input.guest : b.data.guest);
  if (!guest.success) return null;
  return { quote: b.data.quote, guest: guest.data, replyTo: s?.replyTo ?? b.data.replyTo };
}

/** Circle's test USDC on Hedera testnet: what fees and trip prices are paid in. */
const USDC = "0.0.429274";

export interface PaidJobConfig {
  feeUsd: string;
  registryId: string;
  facilitatorUrl: string;
  publicUrl: string;
  terms: { undoSeconds: number; deliverWithinSeconds: number; reviewSeconds: number };
}

/**
 * Any agent's paid routes. POST /book costs the fee, paid over x402 into escrow with an undo
 * window (the work starts after it); a bad or expired quote, or a guest without what this job
 * needs, is refused before anything is paid. GET /jobs/:id says how it went. The buyer can
 * cancel the booking afterwards or report a problem, which only they can do.
 */
export function paidJobRoutes<Q extends QuoteBase, W extends WatchBase>(
  app: Hono,
  d: {
    config: PaidJobConfig;
    registry: MandateClient;
    payee: string; // the agent's address, paid out of escrow
    quotes: JsonStore<Q>;
    jobs: JsonStore<PaidJob<W>>;
    worker: JobWorker<Q, W>;
    what: string; // "Book the quoted room."
    guestProblem?: (g: Guest) => string | null; // e.g. a flight needs the date of birth
    /** Jobs whose page text, screenshots and answer are private: /book returns a read token. */
    privateReads?: boolean;
  },
) {
  const feeUnits = parseUsdc(d.config.feeUsd.replace("$", ""));
  const totalFor = (key?: string) =>
    (feeUnits + BigInt((key && d.quotes.get(key)?.priceUnits) || "0")).toString();
  const resource = new x402ResourceServer(
    new HTTPFacilitatorClient({ url: d.config.facilitatorUrl }),
  ).register(NETWORK, new MandateServerScheme([d.config.registryId]));

  app.post("/book", async (c, next) => {
    const b = readBook(c, await c.req.json().catch(() => null));
    if (!b) return c.json({ error: "bad_request" }, 400);
    const q = d.quotes.get(b.quote);
    if (!q || q.expiresAtMs < Date.now()) return c.json({ error: "quote_expired" }, 410);
    // The price is the fee plus this quote's trip price: the header names the quote it's for.
    if (c.req.header("x-quote") !== b.quote)
      return c.json(
        { error: "bad_request", message: "x-quote must name the quote being booked" },
        400,
      );
    const bad = d.guestProblem?.(b.guest);
    if (bad) return c.json({ error: "guest_details", message: bad }, 422);
    await next();
  });

  app.use(
    paymentMiddleware(
      {
        "POST /book": {
          accepts: {
            scheme: "exact",
            network: NETWORK,
            // Fee + trip price, in exact USDC units (no rounding through dollars).
            price: (ctx) => ({ asset: USDC, amount: totalFor(ctx.adapter.getHeader("x-quote")) }),
            payTo: d.config.registryId, // held until the job is done
            extra: { escrow: { payee: d.payee, ...d.config.terms } },
          },
          description: `${d.what} Pay on delivery, with an undo window.`,
        },
      },
      resource,
    ),
  );

  app.post("/book", async (c) => {
    const b = readBook(c, await c.req.json()) as Book;
    const { escrowId } = escrowIdFromHeader(c.req.header("PAYMENT-SIGNATURE") ?? "");
    const escrow = await d.registry.getEscrow(escrowId);
    const quote = d.quotes.get(b.quote) as Q;
    if (
      escrow.state !== "held" ||
      escrow.payee.toLowerCase() !== d.payee.toLowerCase() ||
      escrow.amount < BigInt(totalFor(b.quote))
    ) {
      return c.json({ error: "payment_not_held", reason: "not held for this agent" }, 402);
    }
    // The buyer chose the timing inside what it signed: it must be what we offered.
    const problem = termsProblem(escrow, d.config.terms);
    if (problem) {
      // The money is already in escrow for terms we won't work to: give it straight back.
      const refundTx = await d.worker.refundRejected(escrowId);
      return c.json(
        { error: "payment_not_held", reason: problem, refunded: !!refundTx, refundTx },
        402,
      );
    }
    const read = d.privateReads ? newReadToken() : undefined;
    const job: PaidJob<W> = {
      escrowId,
      quoteKey: b.quote as Hex,
      task: quote.task,
      guest: b.guest,
      status: "held",
      startsAt: Number(escrow.startsAt),
      ...(b.replyTo ? { replyTo: b.replyTo } : {}),
      ...(read ? { readTokenHash: read.hash } : {}),
    };
    d.jobs.set(escrowId, job);
    d.worker.schedule(job);
    return c.json(
      {
        status: "accepted",
        escrowId,
        startsAt: job.startsAt,
        jobUrl: `${d.config.publicUrl}/jobs/${escrowId}`,
        // The read token is a secret: to a buyer that gave a key it comes sealed.
        ...(read && b.replyTo
          ? {
              sealed: sealJson(
                b.replyTo,
                { readToken: read.token },
                aadFor("book-reply", d.payee, escrowId),
              ),
            }
          : read
            ? { readToken: read.token }
            : {}),
      },
      202,
    );
  });

  app.get("/jobs/:id", (c) => {
    const job = d.jobs.get(c.req.param("id"));
    if (!job) return c.json({ error: "not_found" }, 404);
    // A private job shows a stranger only how it stands: what it saw and found is the buyer's.
    if (d.privateReads && !readAllowed(job, c.req.header("authorization")))
      return c.json(publicStatus(job));
    const { guest: _private, card, readTokenHash: _hash, replyTo: _to, ...shown } = job;
    // Of its card, only what a receipt shows: never a number or code.
    return c.json({
      ...shown,
      ...(card
        ? { card: { last4: card.last4, merchant: card.merchant, status: card.status } }
        : {}),
    });
  });

  // The buyer cancels the booking after it was made, with a signature only the buyer can make.
  app.post("/jobs/:id/cancel-booking", async (c) => {
    const body = z
      .object({ signature: z.string().regex(/^0x[0-9a-fA-F]+$/) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    const r = await d.worker.cancelBooking(c.req.param("id"), body.data.signature as Hex);
    const status = { not_found: 404, not_the_buyer: 403, cancelled: 200 }[r.outcome];
    return c.json(r, status as 200);
  });

  // The buyer reported a problem (and disputed the escrow on Hedera, which we check first).
  app.post("/jobs/:id/dispute", async (c) => {
    const body = z
      .object({ reason: z.string().max(200).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    const r = await d.worker.onDispute(
      c.req.param("id"),
      body.success ? (body.data.reason ?? "no reason given") : "no reason given",
    );
    return c.json(r, r.outcome === "not_found" ? 404 : r.outcome === "not_disputed" ? 409 : 200);
  });
}
