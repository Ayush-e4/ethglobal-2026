import {
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  encodePaymentSignatureHeader,
} from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import type { Hono } from "hono";
import { RpcError, X402 } from "./types";

export interface Reply {
  status: number;
  json: Record<string, unknown> | null;
  headers: Headers;
}

/**
 * Calls the agent's own REST route in process. The A2A endpoint never re-implements pricing,
 * the 402, verification or settlement: it asks the same routes (GET /quote, POST /book, GET
 * /answer) an x402 REST client would, so there is one payment path and it stays the same.
 */
export async function call(
  app: Hono,
  origin: string,
  method: "GET" | "POST",
  path: string,
  o: { query?: Record<string, unknown>; headers?: Record<string, string>; body?: unknown } = {},
): Promise<Reply> {
  const url = new URL(path, origin);
  for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, String(v));
  const res = await app.request(
    new Request(url, {
      method,
      headers: { ...(o.body ? { "content-type": "application/json" } : {}), ...o.headers },
      ...(o.body ? { body: JSON.stringify(o.body) } : {}),
    }),
  );
  const json = (await res.json().catch(() => null)) as Reply["json"];
  return { status: res.status, json, headers: res.headers };
}

/** The payment terms of a 402 (x402 v2: in the PAYMENT-REQUIRED header), as the a2a-x402 extension carries them. */
export function termsOf(r: Reply) {
  const h = r.headers.get("PAYMENT-REQUIRED");
  if (r.status !== 402 || !h) return null;
  try {
    return decodePaymentRequiredHeader(h);
  } catch {
    return null;
  }
}

/** The settlement receipt of a paid response (PAYMENT-RESPONSE), an x402 SettleResponse. */
export function receiptOf(r: Reply) {
  const h = r.headers.get("PAYMENT-RESPONSE");
  if (!h) return null;
  try {
    return decodePaymentResponseHeader(h);
  } catch {
    return null;
  }
}

/** The payment the client submitted, checked for shape, as the PAYMENT-SIGNATURE header. */
export function signatureHeader(payload: unknown): string {
  const p = payload as Partial<PaymentPayload> | null;
  if (!p || typeof p !== "object" || !p.accepted || typeof p.payload !== "object" || !p.payload)
    throw new RpcError(
      -32602,
      `invalid params: message metadata "${X402.payload}" must be an x402 PaymentPayload (x402Version, accepted, payload)`,
    );
  return encodePaymentSignatureHeader(p as PaymentPayload);
}

/** The a2a-x402 error code (spec section 6) for a payment that did not go through. */
export function errorCode(reason: string | undefined, r: Reply) {
  const why = `${reason ?? ""} ${String(r.json?.error ?? "")}`.toLowerCase();
  if (/signature/.test(why)) return "INVALID_SIGNATURE";
  if (/expire|valid_before|timeout/.test(why)) return "EXPIRED_PAYMENT";
  if (/nonce|duplicate|already/.test(why)) return "DUPLICATE_NONCE";
  if (/network/.test(why)) return "NETWORK_MISMATCH";
  if (/amount|insufficient_amount/.test(why)) return "INVALID_AMOUNT";
  if (/funds|balance|allowance/.test(why)) return "INSUFFICIENT_FUNDS";
  return "SETTLEMENT_FAILED";
}
