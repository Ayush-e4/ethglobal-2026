import type { MandateClient } from "@app/mandates";
import { AnswerSchema } from "@app/shared";
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { type Hex, keccak256, type LocalAccount, toHex } from "viem";
import { MandateClientScheme, type SignedPayment, UnexpectedTerms } from "./client-scheme";
import type { HederaIds } from "./ids";
import { NETWORK } from "./payload";

export class PayError extends Error {}
/** The agent refused before anything was paid, and said why (e.g. a flight needs a birth date). */
export class AgentRefused extends PayError {}

/**
 * What a lookup agent puts on-chain when it marks an escrowed lookup delivered, and what the
 * buyer recomputes from the answer it received: keccak256 of the answer's JSON text.
 */
export const answerHash = (answer: unknown, salt?: string): Hex =>
  keccak256(toHex(salt ? `${JSON.stringify(answer)}|${salt}` : JSON.stringify(answer)));

/**
 * A sealed lookup (docs/sealed-jobs.md): `param` is the request's `sealed` query parameter (the
 * input, sealed to the agent) and `open` reads its sealed reply. A sealed reply carries a `salt`
 * the agent mixed into the delivery hash, so the public hash can't confirm a guessed answer.
 */
export interface SealedLookup {
  param: string;
  open(body: unknown): unknown;
}

/**
 * A lookup: the buyer's key pays the agent's fee straight to it (no escrow: the answer is the
 * delivery), and the answer comes back in the same request. A lookup with no answer is refused
 * before any payment is asked for. Used by the concierge (a user's limit) and by agents that hire
 * agents (Scout, from its own mandate): `agent` signs, `owner` is whose money moves.
 *
 * With `escrow`, the buyer takes the lookup's second payment option instead: the fee is held in
 * the registry, on the agent's short escrow terms, and the answer still comes back in the same
 * response. The caller then releases it or disputes it. It refuses a 402 that offers no escrow.
 */
export async function payForAnswer(d: {
  registry: MandateClient;
  ids: HederaIds;
  concierge: LocalAccount; // the key the mandate names as its agent
  mandateId: bigint;
  ownerAccount: string;
  endpoint: string;
  input: Record<string, unknown>;
  expect: { maxAmount: bigint; payee: `0x${string}` }; // its listed fee, to it
  escrow?: { minReviewSeconds?: number; onSigned?: (p: SignedPayment) => void };
  sealed?: SealedLookup; // send the input sealed (`input` is then not put in the URL)
  fetchImpl?: typeof fetch;
}) {
  const scheme = new MandateClientScheme({
    expect: d.escrow
      ? { ...d.expect, escrowOnly: true, minReviewSeconds: d.escrow.minReviewSeconds }
      : d.expect,
    onSigned: d.escrow?.onSigned,
    agent: d.concierge,
    mandateId: d.mandateId,
    owner: d.ownerAccount,
    registry: d.registry,
    ids: d.ids,
  });
  // The first option is the direct payment; an escrow buyer picks the one that is held instead.
  const client = new x402Client(
    d.escrow
      ? (_v, options) => {
          const held = options.find((o) => o.extra?.escrow);
          if (!held) throw new UnexpectedTerms("this agent doesn't offer to be paid into escrow");
          return held;
        }
      : undefined,
  ).register(NETWORK, scheme);
  const pay = wrapFetchWithPayment(d.fetchImpl ?? fetch, client);
  const url = new URL("answer", d.endpoint.endsWith("/") ? d.endpoint : `${d.endpoint}/`);
  if (d.sealed) url.searchParams.set("sealed", d.sealed.param);
  else for (const [k, v] of Object.entries(d.input)) url.searchParams.set(k, String(v));
  const res = await pay(url, { signal: AbortSignal.timeout(60_000) });
  let json = (await res.json().catch(() => null)) as {
    answer?: unknown;
    salt?: string;
    message?: string;
  } | null;
  if (d.sealed && res.status === 200) {
    try {
      json = d.sealed.open(json) as typeof json;
    } catch {
      throw new PayError("the agent's reply could not be opened");
    }
  }
  if (res.status === 404)
    throw new AgentRefused(json?.message ?? "Nothing found: nothing was charged.");
  const settled = res.headers.get("PAYMENT-RESPONSE");
  const payment = settled ? decodePaymentResponseHeader(settled) : null;
  const answer = AnswerSchema.safeParse(json?.answer);
  if (!res.ok || !payment?.success || !answer.success)
    throw new PayError(
      payment && !payment.success ? (payment.errorReason ?? "refused") : `HTTP ${res.status}`,
    );
  return {
    answer: answer.data,
    payTx: payment.transaction,
    /** keccak256 of the answer exactly as it came, to compare with what the agent delivers. */
    answerHash: answerHash(json?.answer, json?.salt),
  };
}
