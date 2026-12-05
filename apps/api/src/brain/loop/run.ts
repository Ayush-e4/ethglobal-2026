import { createHash } from "node:crypto";
import type { Card, McpApprovalCard } from "@app/shared";
import type { BrainDeps, Turn } from "../deps";
import { INSTRUCTIONS } from "../instructions";
import { citations, closeDanglingCalls, searchCount } from "../items";
import { waitingNote } from "../mcp/items";
import type { McpTool } from "../mcp/tools";
import { ALL_TOOLS, maxHostedCalls, toolChoice } from "../tool-defs";
import type { Item, LunaRequest } from "../types";
import { recordCodeSessions, recordUsage } from "../usage";
import { containersIn, filesCard, newContainers } from "./code";
import { afterMcp } from "./mcp";
import { modelRound } from "./round";
import { runCalls } from "./tools";

export interface LoopInput {
  turn: Turn;
  sent: Item[]; // profile, history, this turn's context note, the user's message
  history: Item[]; // the replayed history (its code containers were billed already)
  trivial: boolean; // a greeting: no reasoning on the first round
  searchesLeft: number;
  codeLeft: number;
  mcpTools?: McpTool[]; // the person's own MCP servers, after the fixed tools (docs/mcp-tools.md)
  mcpLeft?: number; // MCP tool runs left today
  signal?: AbortSignal;
  agentName?: (skill: string) => string | undefined;
  now: Date;
}

export interface LoopOutput {
  text: string;
  cards: Card[];
  items: Item[]; // what the model made this turn, every call answered
  suggestions: string[];
  ended?: "stopped" | "error";
  rounds: number;
  cost: number;
}

const STOPPED = "(stopped)";
const BROKE =
  "(I couldn't finish this reply: the connection to the model failed. Ask again for the rest.)";

const hash = (s: string, n: number) => createHash("sha256").update(s).digest("hex").slice(0, n);

/** One cache key per person: their chats share the cached instructions, tools and profile. */
export const cacheKey = (userId: string) => `u:${hash(`cache:${userId}`, 24)}`;

/** The space a note needs after the reply so far: none at the start, else a blank line. */
const gapBefore = (s: string) => {
  if (!s.trim() || s.endsWith("\n\n")) return "";
  return s.endsWith("\n") ? "\n" : "\n\n";
};

/** An assistant message we write ourselves (the text a stopped or broken round showed). */
const assistantSaid = (text: string): Item => ({
  type: "message",
  role: "assistant",
  content: [{ type: "output_text", text, annotations: [] }],
});

/**
 * The turn's model loop: at most `maxRounds` round-trips; tools between them (read-only ones in
 * parallel, the rest in order); usage recorded per response and per code container; Stop honoured
 * at safe points (while streaming, between tool groups, between rounds; never inside a payment);
 * transient errors retried before anything streamed and never after money moved; suggestions
 * collected from suggest_followups with no extra round.
 */
export async function runLoop(d: BrainDeps, o: LoopInput): Promise<LoopOutput> {
  const { turn, signal } = o;
  const { db, limits } = d;
  const emit = turn.emit;
  const userId = turn.user.id;
  const tag = { userId, chatId: turn.chatId };
  const produced: Item[] = [];
  const cards: Card[] = [];
  const sources = new Map<string, string>();
  const billed = containersIn(o.history);
  let reply = "";
  let partial = ""; // what the interrupted round streamed (not in `produced`)
  let searchesLeft = o.searchesLeft;
  let codeLeft = o.codeLeft;
  let cost = 0;
  let rounds = 0;
  let moneyRan = false;
  let suggestions: string[] = [];
  let ended: "stopped" | "error" | undefined;
  const mcpTools = o.mcpTools ?? [];
  const labels = mcpTools.map((t) => t.server_label);
  const tools = mcpTools.length ? [...ALL_TOOLS, ...mcpTools] : ALL_TOOLS;
  let mcpLeft = labels.length ? Math.min(o.mcpLeft ?? 0, limits.mcpCallsPerTurn) : 0;
  let waiting: McpApprovalCard[] = []; // approval cards: the turn ends to wait for the person's answer

  for (let round = 0; round < limits.maxRounds; round++) {
    if (signal?.aborted) {
      ended = "stopped";
      break;
    }
    rounds++;
    const effort = o.trivial && round === 0 ? "none" : "low";
    const hosted = maxHostedCalls(searchesLeft, codeLeft, mcpLeft);
    const req: LunaRequest = {
      instructions: INSTRUCTIONS,
      input: [...o.sent, ...produced],
      tools,
      tool_choice: toolChoice({
        searchesLeft,
        codeLeft,
        last: round === limits.maxRounds - 1,
        mcp: { all: labels, usable: mcpLeft > 0 ? labels : [] },
      }),
      parallel_tool_calls: true,
      reasoning: effort === "none" ? { effort } : { effort, summary: "auto" },
      text: { verbosity: "low" },
      max_output_tokens: limits.maxOutputTokens,
      ...(hosted ? { max_tool_calls: hosted } : {}),
      include: ["reasoning.encrypted_content"],
      prompt_cache_key: cacheKey(userId),
      safety_identifier: hash(userId, 32),
      truncation: "auto",
      store: false,
    };
    const r = await modelRound(
      { luna: d.luna, emit, signal, retryBaseMs: limits.retryBaseMs },
      req,
      !moneyRan,
    );
    if (r.kind !== "ok") {
      // Nothing happened at all: let the caller fail the turn (safe to retry whole).
      if (r.kind === "failed" && !reply && !r.text && produced.length === 0) throw r.error;
      reply += r.text;
      partial = r.text;
      ended = r.kind === "stopped" ? "stopped" : "error";
      if (r.kind === "failed")
        d.log(`assistant: model failed mid-turn: ${String(r.error).slice(0, 160)}`);
      break;
    }
    const { response } = r;
    reply += r.text;
    suggestions = []; // only the round that ends the turn may offer them
    const searches = searchCount(response);
    const fresh = newContainers(response.output, billed);
    cost += await recordUsage(db, { ...tag, purpose: "chat" }, response.usage, searches);
    cost += await recordCodeSessions(db, tag, fresh);
    searchesLeft = Math.max(0, searchesLeft - searches);
    codeLeft = Math.max(0, codeLeft - fresh);
    if (searches > 0) {
      turn.untrusted = true;
      turn.readWeb = true;
    }
    if (response.output.some((i) => i.type === "code_interpreter_call")) turn.untrusted = true;
    produced.push(...response.output);
    for (const c of citations(response.output)) sources.set(c.url, c.title);
    const mcp = await afterMcp(db, turn, response.output, { emit, cards });
    mcpLeft = Math.max(0, mcpLeft - mcp.used);
    // It asked to run a tool that needs the person's OK: the reply ends here, with the cards; the
    // answer comes as the next turn. Calls beside the ask aren't run ("(not run)" below).
    if (mcp.asks.length) {
      waiting = mcp.asks;
      break;
    }

    const calls = response.output.filter((i) => i.type === "function_call");
    if (calls.length === 0 || response.status === "incomplete") break;
    const done = await runCalls(d, turn, calls, { emit, cards, signal, agentName: o.agentName });
    produced.push(...done.outputs);
    if (done.moneyRan) moneyRan = true;
    if (done.suggestions) suggestions = done.suggestions;
    if (done.stopped) {
      ended = "stopped";
      break;
    }
    // The answer is written and only suggestions came with it: no round for them.
    if (done.onlySuggest && r.text.trim()) break;
    if (reply && !reply.endsWith("\n")) {
      reply += "\n\n";
      emit({ type: "text", delta: "\n\n" });
    }
  }

  if (waiting.length && !ended && !reply.trim()) {
    reply = waitingNote(waiting);
    emit({ type: "text", delta: reply }); // shown and saved as the message, not as a model item
  }
  if (ended) {
    const note = ended === "stopped" ? STOPPED : BROKE;
    const gap = gapBefore(reply);
    reply = `${reply}${gap}${note}`;
    emit({ type: "text", delta: `${gap}${note}` });
    produced.push(assistantSaid(partial.trim() ? `${partial.trimEnd()}\n\n${note}` : note));
  }

  if (sources.size > 0) {
    const card: Card = {
      type: "sources",
      sources: [...sources].slice(0, 8).map(([url, title]) => ({ url, title })),
    };
    cards.push(card);
    emit({ type: "card", card });
  }
  const files = filesCard(produced, o.now);
  if (files) {
    cards.push(files);
    emit({ type: "card", card: files });
  }
  if (ended) suggestions = [];
  if (suggestions.length > 0) emit({ type: "suggestions", items: suggestions });

  return {
    text: reply.trim(),
    cards,
    items: closeDanglingCalls(produced),
    suggestions,
    ended,
    rounds,
    cost,
  };
}
