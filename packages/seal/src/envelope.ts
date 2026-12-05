import { gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { b64, concatBytes, SealError, unb64, utf8ToBytes } from "./encoding";
import { keypairFromSeed, PUBLIC_KEY_LENGTH, SEED_LENGTH, X25519_PUB } from "./keys";

export const ALG = "x25519+mlkem768/hkdf-sha256/aes-256-gcm";
const PAD = 256; // plaintexts are padded up to a multiple of this: a length says little

/** A sealed message: only the holder of the recipient's secret key can read it. */
export interface Envelope {
  v: 1;
  alg: typeof ALG;
  epk: string; // the sender's ephemeral X25519 public key (32 bytes)
  kemCt: string; // the ML-KEM-768 ciphertext (1088 bytes)
  nonce: string; // AES-GCM nonce (12 bytes)
  ct: string; // the padded plaintext, encrypted, with its 16-byte tag
  aad?: string; // the context it was sealed for, as text (informational: open() checks its own)
}

const asBytes = (a: Uint8Array | string) => (typeof a === "string" ? utf8ToBytes(a) : a);

/**
 * The AES key: HKDF-SHA256 over both shared secrets, bound to everything public in the exchange
 * (ephemeral key, ML-KEM ciphertext, the recipient's whole public key), so a break of one of
 * the two schemes alone reveals nothing, and a ciphertext cannot be re-pointed at another key.
 */
function messageKey(
  ssX: Uint8Array,
  ssK: Uint8Array,
  epk: Uint8Array,
  kemCt: Uint8Array,
  rcpt: Uint8Array,
) {
  const info = concatBytes(utf8ToBytes("shikigami/seal/v1|"), epk, kemCt, sha256(rcpt));
  return hkdf(sha256, concatBytes(ssX, ssK), utf8ToBytes(ALG), info, 32);
}

const pad = (m: Uint8Array) => {
  const framed = concatBytes(new Uint8Array(new Uint32Array([m.length]).buffer), m);
  const out = new Uint8Array(Math.ceil(framed.length / PAD) * PAD);
  out.set(framed);
  return out;
};
const unpad = (p: Uint8Array) => {
  const n = new DataView(p.buffer, p.byteOffset, 4).getUint32(0, true);
  if (n > p.length - 4) throw new SealError("the envelope could not be opened");
  return p.slice(4, 4 + n);
};

/** Seals `plaintext` to a recipient's public key, bound to `aad` (the job it is for). */
export function seal(
  recipientPub: Uint8Array,
  plaintext: Uint8Array | string,
  aad: Uint8Array | string,
): Envelope {
  if (recipientPub.length !== PUBLIC_KEY_LENGTH)
    throw new SealError("that is not a sealing public key");
  const xs = x25519.utils.randomSecretKey();
  const epk = x25519.getPublicKey(xs);
  const ssX = x25519.getSharedSecret(xs, recipientPub.slice(0, X25519_PUB));
  const { cipherText: kemCt, sharedSecret: ssK } = ml_kem768.encapsulate(
    recipientPub.slice(X25519_PUB),
  );
  const key = messageKey(ssX, ssK, epk, kemCt, recipientPub);
  const nonce = randomBytes(12);
  const ct = gcm(key, nonce, asBytes(aad)).encrypt(pad(asBytes(plaintext)));
  return {
    v: 1,
    alg: ALG,
    epk: b64(epk),
    kemCt: b64(kemCt),
    nonce: b64(nonce),
    ct: b64(ct),
    ...(typeof aad === "string" ? { aad } : {}),
  };
}

/**
 * Opens an envelope with the recipient's secret key (the seed). `aad` must be the context the
 * sender sealed it for: an envelope moved to another agent or another job fails here, as does
 * any change to any part of it. Always throws SealError, never says which part was wrong.
 */
export function open(
  secretKey: Uint8Array,
  envelope: Envelope,
  aad: Uint8Array | string,
): Uint8Array {
  try {
    if (envelope?.v !== 1 || envelope.alg !== ALG) throw new SealError("unsupported envelope");
    if (typeof aad === "string" && envelope.aad !== undefined && envelope.aad !== aad)
      throw new SealError("wrong context");
    if (secretKey.length !== SEED_LENGTH) throw new SealError("bad key");
    const epk = unb64(envelope.epk, "epk");
    const kemCt = unb64(envelope.kemCt, "kemCt");
    const nonce = unb64(envelope.nonce, "nonce");
    if (epk.length !== 32 || nonce.length !== 12) throw new SealError("bad envelope");
    const { publicKey } = keypairFromSeed(secretKey);
    const ssX = x25519.getSharedSecret(secretKey.slice(0, 32), epk);
    const ssK = ml_kem768.decapsulate(kemCt, ml_kem768.keygen(secretKey.slice(32)).secretKey);
    const key = messageKey(ssX, ssK, epk, kemCt, publicKey);
    return unpad(gcm(key, nonce, asBytes(aad)).decrypt(unb64(envelope.ct, "ct")));
  } catch {
    throw new SealError("the envelope could not be opened");
  }
}
