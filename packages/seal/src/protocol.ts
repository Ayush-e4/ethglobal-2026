import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { b64, bytesToHex, SealError, unb64, utf8ToBytes } from "./encoding";
import { type Envelope, open, seal } from "./envelope";
import { decodePublicKey } from "./keys";

/**
 * How a Shikigami buyer and agent use envelopes. Every envelope is sealed to one purpose in one
 * context, so it opens nowhere else:
 *   quote        the form input of GET /quote, for this agent and task
 *   quote-reply  its offers, for the request they answer
 *   book         the traveller (and reply key) of POST /book, for this agent and quote
 *   book-reply   what /book returns that is private (the read token), for that request
 *   answer       a lookup's input, for this agent
 *   answer-reply the lookup's answer, for the request it answers
 *   result       a finished job's result, for this agent and escrow
 */
export type Purpose =
  | "quote"
  | "quote-reply"
  | "book"
  | "book-reply"
  | "answer"
  | "answer-reply"
  | "result"
  | "a2a"
  | "a2a-result";

export const aadFor = (purpose: Purpose, ...parts: string[]): string =>
  ["shikigami.seal.v1", purpose, ...parts.map((p) => p.toLowerCase())].join("|");

/** An envelope as one URL-safe string (a query parameter, a text part): base64url of its JSON. */
export const encodeEnvelope = (e: Envelope): string => b64(utf8ToBytes(JSON.stringify(e)));

const MAX_ENVELOPE_CHARS = 64_000;
export function decodeEnvelope(s: string): Envelope {
  if (typeof s !== "string" || s.length > MAX_ENVELOPE_CHARS) throw new SealError("bad envelope");
  try {
    const e = JSON.parse(new TextDecoder().decode(unb64(s, "envelope"))) as Envelope;
    if (e?.v !== 1 || typeof e.ct !== "string" || typeof e.kemCt !== "string") throw new Error();
    return e;
  } catch {
    throw new SealError("bad envelope");
  }
}

/** The digest that names a request, so its reply can be bound to it. */
export const digestOf = (encoded: string): string =>
  bytesToHex(sha256(utf8ToBytes(encoded))).slice(0, 32);

export const sealJson = (publicKey: string, value: unknown, aad: string): Envelope =>
  seal(decodePublicKey(publicKey), JSON.stringify(value), aad);

export const openJson = <T = unknown>(secretKey: Uint8Array, e: Envelope, aad: string): T => {
  try {
    return JSON.parse(new TextDecoder().decode(open(secretKey, e, aad))) as T;
  } catch {
    throw new SealError("the envelope could not be opened");
  }
};

/**
 * A commitment to something private, for a public record: HMAC-SHA256 under a key only the
 * committer has (derived from its signing key). Unlike a plain hash, a guess at the content
 * ("LINK USDC") can't be checked against it; the committer can still show what it committed to.
 */
export function commit(commitKey: Uint8Array, domain: string, data: unknown): string {
  return `c:${bytesToHex(hmac(sha256, commitKey, utf8ToBytes(`${domain}|${JSON.stringify(data)}`))).slice(0, 32)}`;
}
