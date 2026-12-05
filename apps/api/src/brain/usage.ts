import { and, eq, gte, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { chats, messages, modelUsage } from "../db/schema";
import type { BrainLimits } from "./config";
import { EMBEDDING_MODEL, MODEL } from "./config";
import type { Usage } from "./types";

/**
 * Assumed list prices in USD per million tokens (an estimate for the cost report, not the
 * invoice): edit here when OpenAI's page says otherwise. Web search is per call.
 */
// gpt-6-luna list prices, $ per million tokens (developers.openai.com pricing, Dec 2026). Writing
// to the prompt cache costs 1.25x input (30-minute TTL); reading from it 0.1x.
const PER_MTOK = { input: 0.1, cacheWrite: 0.125, cachedInput: 0.01, output: 0.5 };
const PER_SEARCH = 10 / 1000; // hosted web search: $10 per 1,000 calls, on top of tokens
export const PER_CODE_SESSION = 0.03; // hosted code interpreter: $0.03 per container, on top of tokens
export const CODE_MODEL = "code_interpreter"; // the `model` of a code session's usage row

export function costOf(u: Usage, searches: number): number {
  const input = u.input_tokens ?? 0;
  const cached = u.input_tokens_details?.cached_tokens ?? 0;
  const written = u.input_tokens_details?.cache_write_tokens ?? 0;
  const plain = Math.max(0, input - cached - written);
  const out = u.output_tokens ?? 0;
  return (
    (plain * PER_MTOK.input +
      written * PER_MTOK.cacheWrite +
      cached * PER_MTOK.cachedInput +
      out * PER_MTOK.output) /
      1e6 +
    searches * PER_SEARCH
  );
}

export type Purpose =
  | "chat"
  | "extract"
  | "consolidate"
  | "summarize"
  | "gate"
  | "task"
  | "watch"
  | "embed"
  | "code" // one hosted code interpreter container (its tokens are in the chat rows)
  | "mcp"; // one tool run on the person's own MCP server (no fee; its tokens are in the chat rows)

export interface UsageTag {
  userId?: string | null;
  chatId?: string | null;
  runId?: string | null;
  purpose: Purpose;
}

/** Writes one row per model response: tokens, searches, estimated cost. Never throws. */
export async function recordUsage(
  db: Db,
  tag: UsageTag,
  u: Usage | undefined,
  searches = 0,
  model: string = MODEL,
): Promise<number> {
  const usage = u ?? {};
  const cost = costOf(usage, searches);
  await db
    .insert(modelUsage)
    .values({
      userId: tag.userId ?? null,
      chatId: tag.chatId ?? null,
      runId: tag.runId ?? null,
      purpose: tag.purpose,
      model,
      inputTokens: usage.input_tokens ?? 0,
      cachedTokens: usage.input_tokens_details?.cached_tokens ?? 0,
      outputTokens: usage.output_tokens ?? 0,
      reasoningTokens: usage.output_tokens_details?.reasoning_tokens ?? 0,
      webSearches: searches,
      costUsd: cost.toFixed(6),
    })
    .catch(() => {});
  return cost;
}

/** Embeddings cost tokens too; they're counted by the characters we sent (about 4 per token). */
export const recordEmbedding = (db: Db, tag: Omit<UsageTag, "purpose">, chars: number) =>
  recordUsage(
    db,
    { ...tag, purpose: "embed" },
    { input_tokens: Math.ceil(chars / 4) },
    0,
    EMBEDDING_MODEL,
  );

/** One row per new code interpreter container: the daily caps count these rows. Never throws. */
export async function recordCodeSessions(
  db: Db,
  tag: Omit<UsageTag, "purpose">,
  sessions: number,
): Promise<number> {
  if (sessions <= 0) return 0;
  const row = {
    userId: tag.userId ?? null,
    chatId: tag.chatId ?? null,
    runId: tag.runId ?? null,
    purpose: "code",
    model: CODE_MODEL,
    costUsd: PER_CODE_SESSION.toFixed(6),
  };
  await db
    .insert(modelUsage)
    .values(Array.from({ length: sessions }, () => row))
    .catch(() => {});
  return sessions * PER_CODE_SESSION;
}

/** One row per tool run on a person's MCP server (model "mcp:<label>"): the daily cap counts them. */
export async function recordMcpCalls(
  db: Db,
  tag: Omit<UsageTag, "purpose">,
  calls: { server: string }[],
): Promise<void> {
  if (calls.length === 0) return;
  await db
    .insert(modelUsage)
    .values(
      calls.map((c) => ({
        userId: tag.userId ?? null,
        chatId: tag.chatId ?? null,
        runId: tag.runId ?? null,
        purpose: "mcp",
        model: `mcp:${c.server}`.slice(0, 64),
      })),
    )
    .catch(() => {});
}

const startOfUtcDay = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

export interface CapState {
  messageCapHit: boolean; // today's message cap is used up
  searchesLeft: number; // web searches this person may still run (also bounded by the global cap)
  codeLeft: number; // code interpreter containers this person may still start today (same)
  mcpLeft: number; // tools this person may still run on their own MCP servers today
}

/** The daily caps, checked before every turn. Messages count the one just sent. */
export async function capState(
  db: Db,
  userId: string,
  limits: BrainLimits,
  now = new Date(),
): Promise<CapState> {
  const since = startOfUtcDay(now);
  const [sent] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .innerJoin(chats, eq(chats.id, messages.chatId))
    .where(
      and(eq(chats.userId, userId), eq(messages.role, "user"), gte(messages.createdAt, since)),
    );
  const [mine] = await db
    .select({ n: sql<number>`coalesce(sum(${modelUsage.webSearches}), 0)::int` })
    .from(modelUsage)
    .where(and(eq(modelUsage.userId, userId), gte(modelUsage.createdAt, since)));
  const [all] = await db
    .select({ n: sql<number>`coalesce(sum(${modelUsage.webSearches}), 0)::int` })
    .from(modelUsage)
    .where(gte(modelUsage.createdAt, since));
  const isCode = eq(modelUsage.purpose, "code");
  const [myCode] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(modelUsage)
    .where(and(eq(modelUsage.userId, userId), isCode, gte(modelUsage.createdAt, since)));
  const [allCode] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(modelUsage)
    .where(and(isCode, gte(modelUsage.createdAt, since)));
  const [myMcp] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(modelUsage)
    .where(
      and(
        eq(modelUsage.userId, userId),
        eq(modelUsage.purpose, "mcp"),
        gte(modelUsage.createdAt, since),
      ),
    );
  return {
    mcpLeft: Math.max(0, limits.mcpCallsPerUserDay - (myMcp?.n ?? 0)),
    messageCapHit: (sent?.n ?? 0) > limits.messagesPerUserDay,
    searchesLeft: Math.max(
      0,
      Math.min(
        limits.webSearchesPerUserDay - (mine?.n ?? 0),
        limits.webSearchesPerDay - (all?.n ?? 0),
      ),
    ),
    codeLeft: Math.max(
      0,
      Math.min(
        limits.codeSessionsPerUserDay - (myCode?.n ?? 0),
        limits.codeSessionsPerDay - (allCode?.n ?? 0),
      ),
    ),
  };
}
