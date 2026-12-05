import type { SealedLookup } from "@app/x402";
import { decodePaymentRequiredHeader } from "@x402/core/http";

/**
 * A request for a quote, the way the protocol allows: ask for the lookup without paying. The
 * agent finds the answer, then answers 402 with its terms for this request (the amount it will
 * take, in the header). Nothing is signed and nothing is paid. An agent that prices each request
 * (a busy hour, a rare token) shows its current price here, which its listing may not.
 *
 * If the agent offers escrow, the escrow option's amount is the price Scout would pay, since
 * Scout only pays into escrow. Returns null when the agent gave no usable terms: the caller then
 * uses the price on its signed listing.
 */
export async function rfqTerms(
  d: { endpoint: string; input: Record<string, unknown>; sealed?: SealedLookup; escrow: boolean },
  fetchImpl: typeof fetch = fetch,
): Promise<bigint | null> {
  const url = new URL("answer", d.endpoint.endsWith("/") ? d.endpoint : `${d.endpoint}/`);
  if (d.sealed) url.searchParams.set("sealed", d.sealed.param);
  else for (const [k, v] of Object.entries(d.input)) url.searchParams.set(k, String(v));
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(8_000) });
    if (res.status !== 402) return null;
    const header = res.headers.get("PAYMENT-REQUIRED");
    if (!header) return null;
    const options = decodePaymentRequiredHeader(header).accepts as {
      amount?: string;
      extra?: { escrow?: unknown };
    }[];
    const wanted = d.escrow ? options.filter((o) => o.extra?.escrow) : options;
    const amounts = wanted
      .map((o) => (o.amount && /^\d+$/.test(o.amount) ? BigInt(o.amount) : null))
      .filter((a): a is bigint => a !== null);
    return amounts.length ? amounts.reduce((m, a) => (a < m ? a : m)) : null;
  } catch {
    return null;
  }
}
