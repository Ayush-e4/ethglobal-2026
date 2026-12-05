import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** base64url without padding: what keys and envelopes look like in a URL, a card or an ENS record. */
export const b64 = (b: Uint8Array): string => Buffer.from(b).toString("base64url");

const B64URL = /^[A-Za-z0-9_-]*$/;
export function unb64(s: string, what = "value"): Uint8Array {
  if (typeof s !== "string" || !B64URL.test(s)) throw new SealError(`${what} is not base64url`);
  return new Uint8Array(Buffer.from(s, "base64url"));
}

/** Everything this package refuses (a bad key, a tampered or misdirected envelope) throws this. */
export class SealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SealError";
  }
}

export { bytesToHex, concatBytes, utf8ToBytes };
