import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { b64, bytesToHex, concatBytes, SealError, unb64, utf8ToBytes } from "./encoding";

/**
 * A sealing keypair is two keypairs, X25519 and ML-KEM-768 (FIPS 203), made from one 96-byte
 * seed: 32 bytes for X25519 and 64 for ML-KEM's own `d || z` seed. The seed is the secret key
 * (small, and the same seed always gives the same pair). The public key is
 * `x25519 public (32) || ml-kem-768 public (1184)` = 1216 bytes.
 */
export const SEED_LENGTH = 96;
export const X25519_PUB = 32;
export const PUBLIC_KEY_LENGTH = X25519_PUB + 1184;

export interface SealKeypair {
  publicKey: Uint8Array;
  secretKey: Uint8Array; // the seed: keep it private
}

export function keypairFromSeed(seed: Uint8Array): SealKeypair {
  if (seed.length !== SEED_LENGTH) throw new SealError(`a seal seed is ${SEED_LENGTH} bytes`);
  const xs = seed.slice(0, 32);
  const kem = ml_kem768.keygen(seed.slice(32));
  return {
    publicKey: concatBytes(x25519.getPublicKey(xs), kem.publicKey),
    secretKey: seed.slice(),
  };
}

export const generateKeypair = (): SealKeypair => keypairFromSeed(randomBytes(SEED_LENGTH));

/**
 * The same sealing keypair every time, from a secret the agent already has (its signing key),
 * so a restart or a redeploy keeps it. HKDF-SHA256 with a domain label: the sealing seed shares
 * nothing usable with the signing key, and the commitment key (for public records) is separate.
 */
export function deriveFromSecret(secret: Uint8Array) {
  if (secret.length < 32) throw new SealError("the secret is too short");
  const salt = utf8ToBytes("shikigami/seal/v1");
  return {
    keypair: keypairFromSeed(hkdf(sha256, secret, salt, utf8ToBytes("keypair"), SEED_LENGTH)),
    commitKey: hkdf(sha256, secret, salt, utf8ToBytes("commitment"), 32),
  };
}

/**
 * One keypair per context from a secret the holder already has (a buyer's key per hire): the
 * same context always gives the same pair, different contexts share nothing.
 */
export function deriveKeypair(secret: Uint8Array, context: string): SealKeypair {
  if (secret.length < 32) throw new SealError("the secret is too short");
  const salt = utf8ToBytes("shikigami/seal/v1/context");
  return keypairFromSeed(hkdf(sha256, secret, salt, utf8ToBytes(context), SEED_LENGTH));
}

export const encodePublicKey = (pub: Uint8Array): string => b64(pub);

/** A public key from its text form, checked for length. Throws SealError on anything else. */
export function decodePublicKey(s: string): Uint8Array {
  const b = unb64(s, "the sealing key");
  if (b.length !== PUBLIC_KEY_LENGTH) throw new SealError("that is not a sealing public key");
  return b;
}

/**
 * What an ENS record or a listing commits to instead of the 1.6 KB key: the SHA-256 of the key,
 * with a domain label. The record is `fingerprint(key)`; a key matches it only if it hashes to it.
 */
export function fingerprint(pub: Uint8Array | string): string {
  const b = typeof pub === "string" ? decodePublicKey(pub) : pub;
  return `sha256:${bytesToHex(sha256(concatBytes(utf8ToBytes("shikigami/seal/v1/key|"), b)))}`;
}
