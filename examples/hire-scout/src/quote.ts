import { formatUsdc } from "@app/shared";

export interface Offer {
  key: string;
  feeUnits: string;
  title?: string;
  summary?: string;
  expiresAt: number;
}

/** GET /quote is free: the agent's signed terms for this job. Refuses a fee above `maxUnits`. */
export async function getQuote(
  quoteUrl: string,
  query: Record<string, string>,
  maxUnits: bigint,
  fetchImpl: typeof fetch = fetch,
): Promise<Offer> {
  const url = new URL(quoteUrl);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
  const json = (await res.json().catch(() => null)) as {
    offers?: Offer[];
    reason?: string;
    error?: string;
  } | null;
  if (!res.ok) throw new Error(`quote refused: HTTP ${res.status} ${json?.error ?? ""}`);
  const offer = json?.offers?.[0];
  if (!offer) throw new Error(`no offer: ${json?.reason ?? "the agent can't do this one"}`);
  if (BigInt(offer.feeUnits) > maxUnits)
    throw new Error(
      `fee ${formatUsdc(BigInt(offer.feeUnits))} USDC is above your limit of ${formatUsdc(maxUnits)}`,
    );
  return offer;
}
