import type { MandateClient } from "@app/mandates";
import { openBookReply, type SealKeypair, sealedBook } from "@app/seal";
import {
  AgentRefused,
  type HederaIds,
  MandateClientScheme,
  NETWORK,
  PayError,
  type SignedPayment,
} from "@app/x402";
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import type { LocalAccount } from "viem";
import { z } from "zod";
import { MIN_REVIEW_SECONDS } from "../market/checks";
import { agentFetcher } from "../net/agent-fetch";
import type { Guest } from "../travellers/service";

/**
 * A test traveller: who a booking is for when no traveller was chosen (scripts and tests), and
 * the placeholder sent to an agent whose job needs nobody's details (POST /book carries a guest).
 */
export const TEST_TRAVELLER = {
  firstName: "Test",
  lastName: "Traveller",
  email: "test.traveller@example.com",
  phone: "+919800000000",
};

// Shared with agents that pay for lookups themselves (Scout): see @app/x402.
export { AgentRefused, PayError, payForAnswer } from "@app/x402";

const Accepted = z.object({
  escrowId: z.string(),
  startsAt: z.number(),
  jobUrl: z.url(),
  readToken: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional()
    .catch(undefined), // Browse: the capability to read this job; a malformed one counts as none
});

/**
 * The one payment path: the AI's key signs an x402 payment its limit allows (held in escrow,
 * with an undo window of at least 30 s), and the agent's paywall settles it through our
 * facilitator. Returns where the money is held and how to follow the job.
 */
export async function payAgent(d: {
  registry: MandateClient;
  ids: HederaIds;
  concierge: LocalAccount;
  mandateId: bigint;
  ownerAccount: string;
  endpoint: string;
  quoteKey: string;
  guest: Guest; // only to this agent
  /** Seals the booking to the agent's key; the job's result comes back sealed to `replyKey`. */
  sealed?: { agentKey: string; replyKey: SealKeypair };
  expect: { maxAmount: bigint; payee: `0x${string}` }; // the quote's fee + price, to its agent
}) {
  let signed: SignedPayment | undefined;
  const scheme = new MandateClientScheme({
    // Held in escrow, with the market's minimum review window: never more or other than quoted.
    expect: { ...d.expect, escrowOnly: true, minReviewSeconds: MIN_REVIEW_SECONDS },
    agent: d.concierge,
    mandateId: d.mandateId,
    owner: d.ownerAccount,
    registry: d.registry,
    ids: d.ids,
    minUndoSeconds: 30,
    onSigned: (p) => {
      signed = p;
    },
  });
  const pay = wrapFetchWithPayment(
    agentFetcher({}, d.endpoint),
    new x402Client().register(NETWORK, scheme),
  );
  const url = new URL("book", d.endpoint.endsWith("/") ? d.endpoint : `${d.endpoint}/`);
  const res = await pay(url, {
    method: "POST",
    // The agent prices the payment from this quote: its fee plus the trip price.
    headers: { "Content-Type": "application/json", "x-quote": d.quoteKey },
    body: JSON.stringify(
      d.sealed
        ? {
            quote: d.quoteKey,
            sealed: sealedBook({
              agent: d.expect.payee,
              agentKey: d.sealed.agentKey,
              quote: d.quoteKey,
              guest: d.guest,
              replyKey: d.sealed.replyKey,
            }),
          }
        : { quote: d.quoteKey, guest: d.guest },
    ),
    signal: AbortSignal.timeout(120_000),
  });
  const settled = res.headers.get("PAYMENT-RESPONSE");
  const payment = settled ? decodePaymentResponseHeader(settled) : null;
  const json = (await res.json().catch(() => null)) as { message?: unknown } | null;
  if (res.status === 422 && typeof json?.message === "string")
    throw new AgentRefused(json.message.slice(0, 300));
  const body = Accepted.safeParse(json);
  const sealedToken = (json as { sealed?: unknown } | null)?.sealed;
  if (res.status !== 202 || !body.success || !payment?.success) {
    const why =
      payment && !payment.success
        ? `${payment.errorReason}${payment.errorMessage ? ` (${payment.errorMessage})` : ""}`
        : `HTTP ${res.status}`;
    throw new PayError(why);
  }
  return {
    ...trustedJob(d.endpoint, signed, body.data),
    // The capability to read this one job (Browse's steps and answer): kept as given, sent back only to it.
    jobToken: body.data.readToken ?? readSealedToken(d, signed, sealedToken),
    payTx: payment.transaction,
    signed,
  };
}

/**
 * What we act on later (undo, a report, cancelling the booking, following the job) must be what
 * we paid, never what the agent says: the escrow is the one our own signature created (its id
 * comes from our limit and nonce), and the job is followed at the agent's listed address. An agent
 * naming another escrow (someone else's) or a link elsewhere is ignored and logged.
 */
export function trustedJob(
  endpoint: string,
  signed: SignedPayment | undefined,
  said: { escrowId: string; startsAt: number; jobUrl: string },
) {
  if (signed?.kind !== "held" || !signed.escrowId)
    throw new PayError("the payment wasn't held in escrow");
  const escrowId = signed.escrowId.toLowerCase() as `0x${string}`;
  if (said.escrowId.toLowerCase() !== escrowId)
    console.error(
      `agent at ${new URL(endpoint).host} named escrow ${said.escrowId}, not ours: ignored`,
    );
  const base = endpoint.endsWith("/") ? endpoint : `${endpoint}/`;
  return {
    escrowId,
    startsAt: said.startsAt,
    jobUrl: new URL(`jobs/${escrowId}`, base).toString(),
  };
}

/** The read token an agent sent sealed (Browse), opened with this hire's key; null if none. */
function readSealedToken(
  d: { sealed?: { replyKey: SealKeypair }; expect: { payee: string } },
  signed: SignedPayment | undefined,
  envelope: unknown,
): string | null {
  if (!d.sealed || !envelope || !signed?.escrowId) return null;
  try {
    const t = openBookReply<{ readToken?: string }>(
      d.sealed.replyKey,
      d.expect.payee,
      signed.escrowId,
      envelope,
    ).readToken;
    return typeof t === "string" && /^[0-9a-f]{64}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}
