import { getJson } from "./http";
import { type Result, timed } from "./report";

export const EXPECTED_AGENTS = [
  "Scout",
  "Browse",
  "Uniswap Price",
  "Bank Check",
  "Uniswap Swap",
  "Quill",
  "Uniswap TWAP",
  "StayWise",
  "SkyHop",
  "PriceGuard",
];

export interface MarketAgent {
  address: string;
  name: string;
  ens?: { name: string; status: string } | null;
  review?: { status?: string };
}

/** Names that are missing from the list, and those present but not review-approved. */
export function auditAgents(agents: MarketAgent[], expected = EXPECTED_AGENTS) {
  const missing = expected.filter((n) => !agents.some((a) => a.name === n));
  const unapproved = agents
    .filter((a) => expected.includes(a.name) && a.review?.status !== "approved")
    .map((a) => `${a.name} (${a.review?.status ?? "no review"})`);
  return { missing, unapproved };
}

/** A card is usable if it names the agent and says where to reach it. */
export function cardProblem(card: unknown, name: string): string | null {
  if (!card || typeof card !== "object") return "not a JSON object";
  const c = card as Record<string, unknown>;
  if (typeof c.name !== "string" || !c.name) return "no name";
  if (c.name.toLowerCase() !== name.toLowerCase()) return `names "${c.name}", not "${name}"`;
  if (typeof c.url !== "string" || !c.url) return "no url";
  return null;
}

/** Scout's books are sound when every message parsed and the lines add up. */
export function booksProblem(books: unknown): string | null {
  const b = books as {
    reconciliation?: { ok?: boolean; rejectedMessages?: number; lines?: number };
  };
  const r = b?.reconciliation;
  if (!r) return "no reconciliation in the books";
  if (r.ok !== true) return "the books' lines do not reconcile";
  if (r.rejectedMessages) return `${r.rejectedMessages} message(s) on the topic were rejected`;
  if (!r.lines) return "the books have no lines";
  return null;
}

interface Detail {
  signedListing?: { record?: { endpoint?: string } };
}

export async function healthChecks(base: string): Promise<Result[]> {
  const api = `${base}/api`;
  const out: Result[] = [];
  let agents: MarketAgent[] = [];

  out.push(
    await timed("api health", async () => {
      const h = await getJson<{ ok?: boolean }>(`${api}/health`);
      if (h.ok !== true) throw new Error(`health says ${JSON.stringify(h)}`);
      return { link: `${api}/health` };
    }),
  );

  out.push(
    await timed("market agents approved", async () => {
      agents = await getJson<MarketAgent[]>(`${api}/market/agents`);
      const { missing, unapproved } = auditAgents(agents);
      if (missing.length) throw new Error(`missing: ${missing.join(", ")}`);
      if (unapproved.length) throw new Error(`not approved: ${unapproved.join(", ")}`);
      return { note: `${agents.length} agents, all expected approved` };
    }),
  );

  // Each agent's card sits under its own listed endpoint, reached through this site's /a proxy.
  for (const name of EXPECTED_AGENTS) {
    out.push(
      await timed(`agent card: ${name}`, async () => {
        const a = agents.find((x) => x.name === name);
        if (!a) throw new Error("not in the market list");
        const d = await getJson<Detail>(`${api}/market/agents/${a.address}`);
        const endpoint = d.signedListing?.record?.endpoint;
        if (!endpoint) throw new Error("its listing has no endpoint");
        const url = `${base}${new URL(endpoint).pathname.replace(/\/$/, "")}/.well-known/agent-card.json`;
        const problem = cardProblem(await getJson(url), name);
        if (problem) throw new Error(`${url}: ${problem}`);
        return { link: url };
      }),
    );
  }

  out.push(
    await timed("ens badges", async () => {
      const named = agents.filter((a) => a.ens);
      if (!named.length) throw new Error("no agent shows an ENS name");
      const bad = named.filter((a) => a.ens?.status !== "verified").map((a) => a.ens?.name);
      if (bad.length) throw new Error(`not verified: ${bad.join(", ")}`);
      const first = named[0]?.ens?.name ?? "";
      const v = await getJson<{ status?: string }>(`${api}/market/ens/${first}`);
      if (v.status !== "verified") throw new Error(`/market/ens/${first} says ${v.status}`);
      return { note: `${named.length} verified (${first} re-checked)` };
    }),
  );

  out.push(
    await timed("live ticker", async () => {
      const l = await getJson<{
        counters?: { agents?: number; records?: number };
        records?: unknown[];
      }>(`${api}/live`);
      if (!l.counters?.agents) throw new Error("no agents in the counters");
      if (!l.records?.length) throw new Error("the ticker has no records");
      return {
        link: `${base}/live`,
        note: `${l.counters.agents} agents, ${l.counters.records} records`,
      };
    }),
  );

  out.push(
    await timed("scout books reconcile", async () => {
      const scout = agents.find((a) => a.name === "Scout");
      if (!scout) throw new Error("Scout is not in the market list");
      const books = await getJson(`${api}/market/agents/${scout.address}/books`, 45_000);
      const problem = booksProblem(books);
      if (problem) throw new Error(problem);
      return { link: `${base}/agents/${scout.address}` };
    }),
  );
  return out;
}
