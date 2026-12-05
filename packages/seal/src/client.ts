import { SealError } from "./encoding";
import type { Envelope } from "./envelope";
import { encodePublicKey, generateKeypair, type SealKeypair } from "./keys";
import { aadFor, digestOf, encodeEnvelope, openJson, sealJson } from "./protocol";

/**
 * The buyer's side of a sealed request: `GET /quote?task=…&sealed=…` or `GET /answer?sealed=…`
 * (one-shot: a fresh reply key per call, gone once the reply is read), and `POST /book` (the
 * caller gives the reply key, because the result comes later).
 */
export interface SealedCall {
  /** The `sealed` query parameter. */
  param: string;
  /** Reads the agent's `{sealed}` reply. Throws SealError if it isn't one for this request. */
  open<T = unknown>(body: unknown): T;
}

const isSealed = (b: unknown): b is { sealed: Envelope } =>
  !!b &&
  typeof b === "object" &&
  "sealed" in b &&
  typeof (b as { sealed: unknown }).sealed === "object";

export function sealedGet(d: {
  purpose: "quote" | "answer";
  agent: string; // the agent's address
  agentKey: string; // its public sealing key
  task?: string; // a quote's task: part of what it is bound to
  input: unknown;
}): SealedCall {
  const reply = generateKeypair();
  const ctx = d.purpose === "quote" ? [d.task ?? ""] : [];
  const param = encodeEnvelope(
    sealJson(
      d.agentKey,
      { input: d.input, replyTo: encodePublicKey(reply.publicKey) },
      aadFor(d.purpose, d.agent, ...ctx),
    ),
  );
  const digest = digestOf(param);
  return {
    param,
    open<T>(body: unknown): T {
      if (!isSealed(body)) throw new SealError("the agent did not seal its reply");
      return openJson<T>(
        reply.secretKey,
        body.sealed,
        aadFor(`${d.purpose}-reply`, d.agent, ...ctx, digest),
      );
    },
  };
}

/** The `sealed` field of POST /book: the traveller, and the key the job's result is sealed to. */
export function sealedBook(d: {
  agent: string;
  agentKey: string;
  quote: string;
  guest: unknown;
  replyKey: SealKeypair;
}): Envelope {
  return sealJson(
    d.agentKey,
    { input: { guest: d.guest }, replyTo: encodePublicKey(d.replyKey.publicKey) },
    aadFor("book", d.agent, d.quote),
  );
}

/** Reads what POST /book sealed to us (the read token), and what a finished job sealed (the result). */
export const openBookReply = <T = unknown>(
  k: SealKeypair,
  agent: string,
  escrowId: string,
  e: unknown,
): T => openJson<T>(k.secretKey, e as Envelope, aadFor("book-reply", agent, escrowId));
export const openResult = <T = unknown>(
  k: SealKeypair,
  agent: string,
  escrowId: string,
  e: unknown,
): T => openJson<T>(k.secretKey, e as Envelope, aadFor("result", agent, escrowId));
