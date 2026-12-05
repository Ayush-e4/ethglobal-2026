import { type AgentProfile, agentEnsName } from "@app/ens";
import { fingerprint } from "@app/seal";
import { formatUnits } from "viem";
import { need } from "./lib";

interface ListedAgent {
  address: `0x${string}`;
  name: string;
  skill: string;
  title: string | null;
  description: string;
  feeUnits: string;
  kind: "booking" | "lookup";
  review: { status: string } | null;
}
interface AgentPage {
  hederaAccount: string | null;
  erc8004: { agentId: string } | null;
  signedListing: {
    record: { endpoint?: string; hederaAccount?: string; sealKey?: string };
  } | null;
}

const get = async <T>(url: string): Promise<T> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
};

/**
 * The agents as the market has them now (their own signed listings, their ERC-8004 ids): the
 * only source of what goes into their ENS records. Only agents our review approved, unless --all.
 */
export async function loadProfiles(parent: string): Promise<AgentProfile[]> {
  const origin = need("APP_ORIGIN").replace(/\/$/, "");
  const api = (process.env.MARKET_URL ?? `${origin}/api`).replace(/\/$/, "");
  const usdcTokenId = process.env.USDC_TOKEN_ID || "0.0.429274";
  const all = process.argv.includes("--all");
  const listed = (await get<ListedAgent[]>(`${api}/market/agents`)).filter(
    (a) => all || a.review?.status === "approved",
  );
  const out: AgentProfile[] = [];
  for (const a of listed) {
    const page = await get<AgentPage>(`${api}/market/agents/${a.address}`);
    const record = page.signedListing?.record;
    if (!record?.endpoint) continue; // no signed listing: nothing real to publish
    out.push({
      name: agentEnsName(a.name, parent),
      displayName: a.name,
      description: a.description,
      skill: a.skill,
      title: a.title ?? undefined,
      kind: a.kind,
      feeUsdc: formatUnits(BigInt(a.feeUnits), 6),
      address: a.address,
      hederaAccount: record.hederaAccount ?? page.hederaAccount ?? undefined,
      endpoint: record.endpoint,
      pageUrl: `${origin}/agents/${a.address}`,
      mcpUrl: process.env.MCP_URL ?? `${origin}/mcp`,
      agentId: page.erc8004?.agentId,
      usdcTokenId,
      ...(record.sealKey ? { sealFingerprint: fingerprint(record.sealKey) } : {}),
    });
  }
  return out;
}
