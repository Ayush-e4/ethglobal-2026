import { randomBytes } from "node:crypto";
import { type Answer, AnswerSchema, checkForm, type Form } from "@app/shared";
import { MandateServerScheme, NETWORK } from "@app/x402";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import type { Hono } from "hono";
import type { Hex } from "viem";
import { escrowIdFromHeader } from "../escrow-id";
import { inputOf } from "../sealed-http";
import { type EscrowedLookups, LOOKUP_ESCROW_TERMS } from "./lookup-escrow";

/** The second way to pay for a lookup: held in the registry until the buyer is satisfied. */
export interface LookupEscrow {
  registryId: string; // MandateRegistry's Hedera id: where the held payment goes
  payee: string; // the agent's address, which marks it delivered
  lookups: EscrowedLookups;
}

/**
 * A lookup agent's paid route, GET /answer: its fee per lookup, paid straight to its own Hedera
 * account (no escrow: the answer is the delivery). The answer is found before payment is asked
 * for, so a lookup that finds nothing (or fails) is never charged; once paid, it's returned.
 *
 * With `escrow` it takes a second payment: the same fee, held in the MandateRegistry on short
 * terms (no undo, 10 minutes to deliver, 5 to review). The answer is returned at once; the agent
 * then marks the escrow delivered with the answer's hash, and the buyer releases or disputes it.
 * The direct payment stays the first option, so a buyer that doesn't ask for escrow pays as before.
 */
export function lookupRoutes(
  app: Hono,
  d: {
    feeUsd: string; // per lookup, e.g. "$0.001"
    accountId: string; // its Hedera account: where it's paid
    facilitatorUrl: string;
    form: Form;
    what: string; // "Look up an IFSC code."
    answer: (input: Record<string, unknown>) => Promise<Answer | null>; // null: nothing found
    escrow?: LookupEscrow;
  },
) {
  const found = new WeakMap<Request, Answer>();
  const resource = new x402ResourceServer(
    new HTTPFacilitatorClient({ url: d.facilitatorUrl }),
  ).register(NETWORK, new MandateServerScheme());

  app.get("/answer", async (c, next) => {
    const filled = checkForm(d.form, inputOf(c), { coerce: true });
    if (!filled.ok) return c.json({ error: "bad_request", issues: filled.problems }, 400);
    const a = await d.answer(filled.values).catch(() => null);
    const ok = a && AnswerSchema.safeParse(a).success ? a : null;
    if (!ok)
      return c.json(
        { error: "not_found", message: "Nothing found for that: nothing was charged." },
        404,
      );
    found.set(c.req.raw, ok);
    await next();
  });
  const direct = {
    scheme: "exact",
    network: NETWORK,
    price: d.feeUsd,
    payTo: d.accountId,
  } as const;
  const held = d.escrow && {
    ...direct,
    payTo: d.escrow.registryId,
    extra: { escrow: { payee: d.escrow.payee, ...LOOKUP_ESCROW_TERMS } },
  };
  app.use(
    paymentMiddleware(
      {
        "GET /answer": {
          accepts: held ? [direct, held] : direct,
          description: `${d.what} Paid per lookup.`,
        },
      },
      resource,
    ),
  );
  app.get("/answer", async (c) => {
    const answer = found.get(c.req.raw);
    const sig = c.req.header("PAYMENT-SIGNATURE");
    const heldPayment =
      d.escrow && sig && decodePaymentSignatureHeader(sig).accepted?.payTo === d.escrow.registryId;
    // A sealed lookup's delivery hash is salted, so the public hash can't confirm a guessed answer.
    // The salt travels in the sealed reply; the buyer mixes it in when it checks the hash.
    const salt = c.get("sealed")?.replyTo ? randomBytes(16).toString("hex") : undefined;
    if (!d.escrow || !sig || !heldPayment) return c.json({ answer });
    const { escrowId } = escrowIdFromHeader(sig);
    const r = await d.escrow.lookups.accept(escrowId, answer, salt);
    if (!r.ok)
      return c.json({ error: "payment_not_held", reason: r.reason, refundTx: r.refundTx }, 402);
    return c.json({
      answer,
      ...(salt ? { salt } : {}),
      escrow: { id: escrowId, status: r.job.status },
    });
  });

  if (d.escrow) {
    const lookups = d.escrow.lookups;
    app.get("/escrows/:id", (c) => {
      const j = lookups.get(c.req.param("id"));
      return j ? c.json(j) : c.json({ error: "not_found" }, 404);
    });
    // The buyer disputed it on Hedera (we check): the fee goes back.
    app.post("/escrows/:id/dispute", async (c) => {
      const r = await lookups.onDispute(c.req.param("id") as Hex);
      return c.json(r, r.outcome === "not_found" ? 404 : r.outcome === "not_disputed" ? 409 : 200);
    });
  }
}
