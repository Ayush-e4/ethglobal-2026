import { sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import type { Memory } from "../../db/schema";
import { rowsOf, vec } from "../sql";

const RRF_K = 60;
const POOL = 40; // candidates from each of the two searches
const HALF_LIFE_DAYS = 14; // events fade; facts and preferences don't
const TOKEN_BUDGET = 800;

export interface Hit {
  memory: Memory;
  score: number;
  similarity: number | null; // cosine similarity to the query, if it was embedded
  textMatch: boolean; // matched the words of the query
}

/** Roughly four characters to a token. */
const tokens = (s: string) => Math.ceil(s.length / 4);

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);
const jaccard = (a: Set<string>, b: Set<string>) => {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both || 1);
};

/** Score = 0.6 rrf + 0.25 recency + 0.15 importance/10 (rrf scaled so the best possible is 1). */
export function scoreOf(rrf: number, m: Memory, now: Date): number {
  const best = 2 / (RRF_K + 1);
  const ageDays = (now.getTime() - m.validFrom.getTime()) / 86_400_000;
  const recency = m.kind === "event" ? 0.5 ** (Math.max(0, ageDays) / HALF_LIFE_DAYS) : 1;
  return 0.6 * (rrf / best) + 0.25 * recency + 0.15 * (m.importance / 10);
}

/**
 * Hybrid search over one person's active memories: the 40 nearest by meaning and the 40 best
 * full-text matches, merged by reciprocal rank, re-scored, near-duplicates dropped, then the top
 * `limit` that fit the token budget. The user filter comes first: exact search per person.
 */
export async function searchMemories(
  db: Db,
  userId: string,
  query: string,
  embedding: number[] | null,
  o: { limit?: number; now?: Date; budget?: number } = {},
): Promise<Hit[]> {
  const now = o.now ?? new Date();
  const ranks = new Map<string, number>();
  const rows = new Map<string, Memory>();
  const sims = new Map<string, number>();
  const texts = new Set<string>();
  const add = (list: (Memory & { sim?: number })[], byText = false) =>
    list.forEach((m, i) => {
      rows.set(m.id, m);
      if (m.sim !== undefined) sims.set(m.id, Number(m.sim));
      if (byText) texts.add(m.id);
      ranks.set(m.id, (ranks.get(m.id) ?? 0) + 1 / (RRF_K + i + 1));
    });
  const cols = sql`id, user_id as "userId", kind, subject, subject_name as "subjectName", content,
    content_hash as "contentHash", tags, importance, confidence, source, status, valid_from as "validFrom",
    valid_to as "validTo", superseded_by as "supersededBy", pinned, last_used_at as "lastUsedAt",
    use_count as "useCount", created_at as "createdAt", updated_at as "updatedAt"`;
  const fix = (r: Memory & { sim?: number }) => ({
    ...r,
    validFrom: new Date(r.validFrom),
    createdAt: new Date(r.createdAt),
    updatedAt: new Date(r.updatedAt),
  });

  if (embedding) {
    const near =
      await db.execute(sql`select ${cols}, 1 - (embedding <=> ${vec(embedding)}::vector) as sim from memories
      where user_id = ${userId} and status = 'active' and embedding is not null
      order by embedding <=> ${vec(embedding)}::vector limit ${POOL}`);
    add(rowsOf<Memory>(near).map(fix));
  }
  if (query.trim()) {
    const text = await db.execute(sql`select ${cols} from memories
      where user_id = ${userId} and status = 'active' and tsv @@ websearch_to_tsquery('english', ${query})
      order by ts_rank_cd(tsv, websearch_to_tsquery('english', ${query})) desc limit ${POOL}`);
    add(rowsOf<Memory>(text).map(fix), true);
  }

  const scored = [...rows.values()]
    .map((memory) => ({
      memory,
      score: scoreOf(ranks.get(memory.id) ?? 0, memory, now),
      similarity: sims.get(memory.id) ?? null,
      textMatch: texts.has(memory.id),
    }))
    .sort((a, b) => b.score - a.score);
  const kept: { hit: Hit; w: Set<string> }[] = [];
  let used = 0;
  for (const hit of scored) {
    const w = words(hit.memory.content);
    if (kept.some((k) => jaccard(k.w, w) > 0.8)) continue; // the same thing said twice
    const cost = tokens(hit.memory.content) + 8;
    if (used + cost > (o.budget ?? TOKEN_BUDGET)) continue;
    used += cost;
    kept.push({ hit, w });
    if (kept.length >= (o.limit ?? 8)) break;
  }
  return kept.map((k) => k.hit);
}

/** Earlier chats' summaries that match, for "that thing we talked about" (top 3). */
export async function searchSummaries(
  db: Db,
  userId: string,
  query: string,
  embedding: number[] | null,
  limit = 3,
): Promise<{ chatId: string; summary: string; createdAt: Date }[]> {
  const out = new Map<string, { chatId: string; summary: string; createdAt: Date; rank: number }>();
  const put = (list: { id: string; chatId: string; summary: string; createdAt: Date }[]) =>
    list.forEach((r, i) => {
      const prev = out.get(r.id);
      const rank = (prev?.rank ?? 0) + 1 / (RRF_K + i + 1);
      out.set(r.id, {
        chatId: r.chatId,
        summary: r.summary,
        createdAt: new Date(r.createdAt),
        rank,
      });
    });
  const pick = sql`id, chat_id as "chatId", summary, created_at as "createdAt"`;
  type Row = { id: string; chatId: string; summary: string; createdAt: Date };
  if (embedding)
    put(
      rowsOf<Row>(
        await db.execute(sql`select ${pick} from chat_summaries where user_id = ${userId} and embedding is not null
          order by embedding <=> ${vec(embedding)}::vector limit 10`),
      ),
    );
  if (query.trim())
    put(
      rowsOf<Row>(
        await db.execute(sql`select ${pick} from chat_summaries where user_id = ${userId}
          and tsv @@ websearch_to_tsquery('english', ${query})
          order by ts_rank_cd(tsv, websearch_to_tsquery('english', ${query})) desc limit 10`),
      ),
    );
  return [...out.values()].sort((a, b) => b.rank - a.rank).slice(0, limit);
}
