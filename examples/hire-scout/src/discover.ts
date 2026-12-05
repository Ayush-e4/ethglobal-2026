import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { DEFAULTS } from "./defaults";
import { sealFromCard } from "./sealed";

/** The parts of the agent's A2A card this script uses (a2a-protocol.org AgentCard). */
export interface Card {
  name: string;
  url: string;
  skills: { id: string; name: string; examples?: string[] }[];
  capabilities: { extensions?: { uri: string; params?: Record<string, unknown> }[] };
  uaid?: string;
}

const X402 = "https://www.x402.org";

/** Where an agent is, from its ENS name: the `agent-endpoint[x402]` text record (ENSIP-26). */
export async function endpointFromEns(name: string, rpc = DEFAULTS.sepoliaRpc) {
  const client = createPublicClient({ chain: sepolia, transport: http(rpc) });
  for (const key of ["agent-endpoint[x402]", "url"]) {
    const value = await client.getEnsText({ name, key }).catch(() => null);
    if (value) return value.replace(/\/+$/, "");
  }
  throw new Error(`${name} has no agent-endpoint[x402] or url record on Sepolia`);
}

/** Reads and checks the agent card. */
export async function discover(baseUrl: string, fetchImpl: typeof fetch = fetch) {
  const url = `${baseUrl.replace(/\/+$/, "")}/.well-known/agent-card.json`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`no agent card at ${url}: HTTP ${res.status}`);
  const card = (await res.json()) as Card;
  const x402 = card.capabilities?.extensions?.find((e) => e.uri === X402)?.params;
  if (!Array.isArray(card.skills) || !card.skills.length || !x402)
    throw new Error(`${url} is not a Shikigami agent card (no skills or x402 terms)`);
  const str = (k: string) => (typeof x402[k] === "string" ? (x402[k] as string) : undefined);
  const quoteUrl = str("quoteUrl");
  const bookUrl = str("bookUrl");
  const payee = str("payee"); // the agent's Hedera account
  if (!quoteUrl || !bookUrl || !payee) throw new Error("the card has no quote/book/payee");
  return {
    card,
    cardUrl: url,
    quoteUrl,
    bookUrl,
    payee,
    feeUnits: str("feeUnits"),
    seal: sealFromCard(card),
  };
}
