import {
  aadFor,
  commit,
  deriveFromSecret,
  type Envelope,
  encodePublicKey,
  fingerprint,
  sealJson,
} from "@app/seal";
import { type Hex, hexToBytes } from "viem";

/**
 * An agent's sealing identity (docs/sealed-jobs.md). The keypair is derived from the agent's own
 * private key (HKDF, domain-labelled), so a restart or a redeploy keeps it and nothing more is
 * stored. The public key goes in its card and its signed listing; its fingerprint goes in its
 * ENS name. The secret never leaves this object.
 */
export interface AgentSealing {
  address: string; // lowercase: the agent every envelope to it is bound to
  publicKey: string; // base64url, 1216 bytes
  fingerprint: string; // sha256:<hex>
  secretKey: Uint8Array;
  /** A commitment to something private, for a public record (see @app/seal `commit`). */
  commit(domain: string, data: unknown): string;
}

export function agentSealing(key: Hex, address: string): AgentSealing {
  const k = deriveFromSecret(hexToBytes(key));
  return {
    address: address.toLowerCase(),
    publicKey: encodePublicKey(k.keypair.publicKey),
    fingerprint: fingerprint(k.keypair.publicKey),
    secretKey: k.keypair.secretKey,
    commit: (domain, data) => commit(k.commitKey, domain, data),
  };
}

/** A finished job's private fields, sealed to the key the buyer gave for it. */
export const sealResult = (
  agent: string,
  escrowId: string,
  replyTo: string,
  fields: Record<string, unknown>,
): Envelope => sealJson(replyTo, fields, aadFor("result", agent, escrowId));

/** A job's private body (Swap's and Browse's /jobs/:id/result): sealed if the buyer gave a key. */
export const sealedIfAsked = (
  job: { replyTo?: string } | undefined,
  agent: string,
  escrowId: string,
  body: object,
): object =>
  job?.replyTo
    ? {
        sealed: sealResult(
          agent.toLowerCase(),
          escrowId,
          job.replyTo,
          body as Record<string, unknown>,
        ),
      }
    : body;

/** A key the buyer sent along: only one that is a well-formed sealing public key is kept. */
export const REPLY_KEY = /^[A-Za-z0-9_-]{1622}$/;
