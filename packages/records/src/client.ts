import type { LocalAccount } from "viem";
import type { DeliveryRecord, ListingRecord } from "./schemas";
import { signRecord } from "./sign";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * An agent's line to the market (Shikigami's API): it signs its listing and its deliveries with
 * its own key and sends them; the market checks the signature, keeps them, and puts them on its
 * public log on Hedera. `url` is the API's base (ours, beside the agents: http://localhost:8787).
 */
export function marketClient(o: {
  url: string;
  account: LocalAccount;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}) {
  const get = o.fetchImpl ?? fetch;
  const log = o.log ?? ((l: string) => console.error(l));
  const base = o.url.endsWith("/") ? o.url : `${o.url}/`;

  async function send(path: string, body: unknown) {
    const res = await get(new URL(path, base), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    // A 4xx is the market's answer (a bad record): trying again won't change it.
    if (res.status >= 400 && res.status < 500)
      throw Object.assign(
        new Error(`market: ${res.status} ${String(json.message ?? json.error)}`),
        {
          final: true,
        },
      );
    if (!res.ok) throw new Error(`market: HTTP ${res.status}`);
    return json;
  }

  /** Tries again while the market is down (it may start after us), never on a refusal. */
  async function persist<T>(what: string, tries: number, fn: () => Promise<T>): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await fn();
      } catch (err) {
        if ((err as { final?: boolean }).final || i >= tries) throw err;
        if (i === 1) log(`market: ${what} not sent yet (${String(err).slice(0, 80)}), retrying`);
        await wait(Math.min(60_000, 2_000 * 2 ** (i - 1)));
      }
    }
  }

  return {
    /** Lists (or updates) the agent. Unchanged listings are kept as they are. */
    async listing(l: Omit<ListingRecord, "agent" | "issuedAt">, tries = 30) {
      const signed = await signRecord(o.account, "listing", {
        ...l,
        agent: o.account.address,
        issuedAt: Math.floor(Date.now() / 1000),
      });
      return persist("listing", tries, () => send("market/records/listing", signed)) as Promise<{
        status: "listed" | "unchanged";
      }>;
    },

    /** Says a paid job was delivered or refunded: the agent's own record of how it did. */
    async delivery(d: Omit<DeliveryRecord, "agent">, tries = 5) {
      const signed = await signRecord(o.account, "delivery", { ...d, agent: o.account.address });
      return persist("delivery", tries, () => send("market/records/delivery", signed));
    },
  };
}

export type MarketClient = ReturnType<typeof marketClient>;
