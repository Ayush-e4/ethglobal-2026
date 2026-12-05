import type { Card, ConciergeEvent } from "@app/shared";
import type { BrainDeps, Turn } from "../deps";
import { SUGGEST } from "../tool-defs";
import { callTool, type Outcome } from "../tools-run";
import type { Item } from "../types";
import { statusFor } from "./status";

/** Tools that only read: several in one round run at the same time. */
export const READ_ONLY = new Set([
  "memory_search",
  "chat_search",
  "find_agents",
  "agent_input",
  "agent_profile",
  "list_open_loops",
  "get_task",
]);

/** Tools that move money: never interrupted by Stop, and no model retry after one ran. */
export const MONEY = new Set(["hire", "ask_agent"]);

const FAILED: Outcome = { result: "The tool failed; say so briefly and offer to try again." };
const NOT_RUN = "(not run: the person stopped this reply)";

/** Suggestions as the app takes them: up to 3, trimmed, under 80 characters, no repeats. */
export function cleanSuggestions(raw: string): string[] {
  let items: unknown;
  try {
    items = (JSON.parse(raw || "{}") as { items?: unknown }).items;
  } catch {
    return [];
  }
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of items) {
    if (typeof x !== "string") continue;
    const s = x.replace(/\s+/g, " ").trim();
    if (!s || s.length > 80 || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
    if (out.length === 3) break;
  }
  return out;
}

export interface CallsDone {
  outputs: Item[]; // one function_call_output per call, in the model's order
  moneyRan: boolean; // hire or ask_agent ran (it may or may not have paid)
  stopped: boolean; // Stop was pressed: the calls after that point were not run
  suggestions: string[] | null; // from suggest_followups, if the model called it
  onlySuggest: boolean; // suggest_followups was the only call: no other tool needs a round
}

export interface CallsIo {
  emit: (e: ConciergeEvent) => void;
  cards: Card[];
  signal?: AbortSignal;
  agentName?: (skill: string) => string | undefined;
}

/**
 * Runs a round's function calls. Read-only calls next to each other run concurrently; anything
 * that changes state or moves money runs alone, in the model's order, after what came before it.
 * Stop is honoured between groups, never inside one, so a payment always finishes. Outputs (and
 * cards) keep the model's order. suggest_followups is answered here, with no tool and no round.
 */
export async function runCalls(
  d: BrainDeps,
  turn: Turn,
  calls: Item[],
  io: CallsIo,
): Promise<CallsDone> {
  const outcomes: (Outcome | null)[] = calls.map(() => null);
  let suggestions: string[] | null = null;
  let moneyRan = false;
  let stopped = false;

  // Groups in order: a run of read-only calls, or one other call.
  const groups: number[][] = [];
  for (const [i, c] of calls.entries()) {
    const name = String(c.name);
    if (name === SUGGEST) {
      suggestions = cleanSuggestions(String(c.arguments ?? ""));
      outcomes[i] = { result: "Shown to the person." };
      continue;
    }
    const last = groups.at(-1);
    const prev = last?.[0] !== undefined ? String(calls[last[0]]?.name) : "";
    if (last && READ_ONLY.has(name) && READ_ONLY.has(prev)) last.push(i);
    else groups.push([i]);
  }

  for (const group of groups) {
    if (io.signal?.aborted) {
      stopped = true;
      break;
    }
    const done = await Promise.all(
      group.map(async (i) => {
        const call = calls[i] as Item;
        const name = String(call.name);
        const args = String(call.arguments ?? "");
        io.emit({ type: "status", ...statusFor(name, args, io.agentName) });
        if (MONEY.has(name)) moneyRan = true;
        return callTool(d, turn, name, args).catch(() => ({ ...FAILED, isError: true }));
      }),
    );
    group.forEach((i, k) => {
      const out = done[k] ?? FAILED;
      outcomes[i] = out;
      if (out.card) {
        io.cards.push(out.card);
        io.emit({ type: "card", card: out.card });
      }
    });
  }

  const outputs = calls.map(
    (c, i): Item => ({
      type: "function_call_output",
      call_id: c.call_id,
      output: outcomes[i]?.result ?? NOT_RUN,
    }),
  );
  return {
    outputs,
    moneyRan,
    stopped,
    suggestions,
    onlySuggest: groups.length === 0 && calls.length > 0,
  };
}
