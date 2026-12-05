/**
 * The one model, and every cost cap. The budget is tiny, so there is exactly one chat model:
 * nothing else in the code names a model. Caps come from env, with the defaults docs/brain.md sets.
 */
export const MODEL = "gpt-6-luna";
export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMS = 1536;

export interface BrainLimits {
  webSearchesPerUserDay: number; // hosted web_search calls one person may use a day
  webSearchesPerDay: number; // and everyone together
  codeSessionsPerUserDay: number; // hosted code interpreter containers one person may start a day
  codeSessionsPerDay: number; // and everyone together
  messagesPerUserDay: number; // chat messages one person may send a day
  mcpCallsPerTurn: number; // tools run on the person's own MCP servers in one reply
  mcpCallsPerUserDay: number; // and in a day
  maxOutputTokens: number; // one chat reply
  maxRounds: number; // model round-trips in one turn
  taskMaxRounds: number; // round-trips in one background task
  taskMaxOutputTokens: number;
  retryBaseMs: number; // backoff before retrying a transient model error (doubles, jittered)
}

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v && Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

export function brainLimits(env: Record<string, string | undefined> = process.env): BrainLimits {
  return {
    webSearchesPerUserDay: num(env.BRAIN_WEB_SEARCHES_PER_USER_DAY, 8),
    webSearchesPerDay: num(env.BRAIN_WEB_SEARCHES_PER_DAY, 150),
    codeSessionsPerUserDay: num(env.BRAIN_CODE_SESSIONS_PER_USER_DAY, 5),
    codeSessionsPerDay: num(env.BRAIN_CODE_SESSIONS_PER_DAY, 40),
    messagesPerUserDay: num(env.BRAIN_MESSAGES_PER_USER_DAY, 60),
    mcpCallsPerTurn: num(env.BRAIN_MCP_CALLS_PER_TURN, 4),
    mcpCallsPerUserDay: num(env.BRAIN_MCP_CALLS_PER_USER_DAY, 30),
    maxOutputTokens: num(env.BRAIN_MAX_OUTPUT_TOKENS, 1200),
    maxRounds: Math.max(1, num(env.BRAIN_MAX_ROUNDS, 6)),
    taskMaxRounds: Math.max(1, num(env.BRAIN_TASK_MAX_ROUNDS, 3)),
    taskMaxOutputTokens: num(env.BRAIN_TASK_MAX_OUTPUT_TOKENS, 2500),
    retryBaseMs: num(env.BRAIN_RETRY_BASE_MS, 500),
  };
}
