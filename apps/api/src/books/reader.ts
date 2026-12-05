import { type BooksRecord, BooksRecordSchema, booksLineFrom, summarize } from "@app/records";
import { z } from "zod";

const Page = z.object({
  messages: z.array(
    z.object({
      sequence_number: z.number(),
      consensus_timestamp: z.string(),
      message: z.string(),
      // A message over 1024 bytes is split by Hedera into chunks that share a first transaction.
      chunk_info: z
        .object({
          initial_transaction_id: z.unknown(),
          number: z.number().int().min(1),
          total: z.number().int().min(1),
        })
        .nullable()
        .optional(),
    }),
  ),
  links: z.object({ next: z.string().nullable().optional() }).optional(),
});

/** One line of an agent's books, as read back from its public HCS topic. */
export interface BooksLine {
  record: BooksRecord;
  seq: number; // its number on the topic
  timestamp: string; // consensus time on Hedera (HashScan opens a transaction by it)
}

export interface BooksRead {
  lines: BooksLine[];
  messages: number; // everything on the topic
  rejected: number; // not a valid, signed books line of this agent
}

/**
 * An agent's books, read straight from its HCS topic through the mirror node. Nothing is trusted
 * from a database: a line counts only if it parses and its signature is the agent's own, and the
 * totals are computed here from the lines. A line id counts once (the first one on the topic).
 */
export function booksReader(d: {
  mirrorUrl: string;
  topicId: string;
  fetchImpl?: typeof fetch;
  ttlMs?: number;
  maxPages?: number;
}) {
  const get = d.fetchImpl ?? fetch;
  let cache: { at: number; byAgent: Map<string, BooksRead> } | null = null;

  async function messages() {
    const out: { seq: number; timestamp: string; json: unknown }[] = [];
    const parts = new Map<
      string,
      { first: { seq: number; timestamp: string }; pieces: Map<number, Buffer> }
    >();
    let path: string | null = `/api/v1/topics/${d.topicId}/messages?order=asc&limit=100`;
    for (let i = 0; path && i < (d.maxPages ?? 20); i++) {
      const res = await get(`${d.mirrorUrl}${path}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`mirror: HTTP ${res.status}`);
      const page = Page.parse(await res.json());
      for (const m of page.messages) {
        const bytes = Buffer.from(m.message, "base64");
        const c = m.chunk_info;
        let whole: Buffer | null = bytes;
        let first = { seq: m.sequence_number, timestamp: m.consensus_timestamp };
        if (c && c.total > 1) {
          // Hold the pieces until the last one arrives, then read them as one message.
          const key = JSON.stringify(c.initial_transaction_id);
          const part = parts.get(key) ?? { first, pieces: new Map<number, Buffer>() };
          part.pieces.set(c.number, bytes);
          parts.set(key, part);
          if (part.pieces.size < c.total) continue;
          parts.delete(key);
          first = part.first;
          const ordered = Array.from({ length: c.total }, (_, n) => part.pieces.get(n + 1));
          whole = ordered.every((x) => x) ? Buffer.concat(ordered as Buffer[]) : null;
        }
        let json: unknown = null;
        try {
          if (whole) json = JSON.parse(whole.toString("utf8"));
        } catch {}
        out.push({ ...first, json });
      }
      path = page.links?.next ?? null;
    }
    return out;
  }

  async function load() {
    const all = await messages();
    const byAgent = new Map<string, BooksRead>();
    const seen = new Set<string>();
    let rejectedAll = 0;
    for (const m of all) {
      const claimed = (m.json as { record?: { agent?: string } } | null)?.record?.agent;
      const line =
        typeof claimed === "string"
          ? await booksLineFrom(m.json, claimed, BooksRecordSchema)
          : null;
      if (!line || seen.has(`${line.agent}:${line.id}`)) {
        rejectedAll++;
        continue;
      }
      seen.add(`${line.agent}:${line.id}`);
      const key = line.agent.toLowerCase();
      const r = byAgent.get(key) ?? { lines: [], messages: 0, rejected: 0 };
      r.lines.push({ record: line, seq: m.seq, timestamp: m.timestamp });
      byAgent.set(key, r);
    }
    for (const r of byAgent.values()) {
      r.messages = all.length;
      r.rejected = rejectedAll;
    }
    return { at: Date.now(), byAgent, all: all.length, rejected: rejectedAll };
  }

  let last: Awaited<ReturnType<typeof load>> | null = null;
  /** The newest read, kept briefly; if the mirror node is down, the last good one stands. */
  async function fresh() {
    if (!cache || Date.now() - cache.at > (d.ttlMs ?? 15_000)) {
      try {
        last = await load();
        cache = { at: last.at, byAgent: last.byAgent };
      } catch (e) {
        if (!cache) throw e; // nothing to show: say so; otherwise the last good read stands
      }
    }
    return cache;
  }
  const withTotals = (r: BooksRead): BooksRead => ({
    ...r,
    messages: last?.all ?? r.messages,
    rejected: last?.rejected ?? 0,
  });
  return {
    topicId: d.topicId,
    /** The agent's books, or null if nothing of its is on the topic. Cached briefly. */
    async read(agent: string): Promise<BooksRead | null> {
      const r = (await fresh())?.byAgent.get(agent.toLowerCase());
      return r ? withTotals(r) : null;
    },
    /** Every agent that keeps books on this topic, by lowercase address. */
    async all(): Promise<Map<string, BooksRead>> {
      const byAgent = (await fresh())?.byAgent ?? new Map<string, BooksRead>();
      return new Map([...byAgent].map(([a, r]) => [a, withTotals(r)]));
    },
  };
}

export type BooksReader = ReturnType<typeof booksReader>;
export { summarize };
