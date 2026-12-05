import type { Card, ChatFile, ChatImage, ConciergeEvent } from "@app/shared";
import type { ToolContext } from "../concierge/tool-types";

/** One Responses API item, kept exactly as the model made it (or as we send it). */
export type Item = { type: string; [key: string]: unknown };

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  output_tokens_details?: { reasoning_tokens?: number };
}

export interface LunaResponse {
  output: Item[];
  usage?: Usage;
  status?: string; // completed | incomplete | failed
  incomplete_details?: { reason?: string } | null;
}

/** A Responses API request, minus the model: the adapter adds the one model itself. */
export interface LunaRequest {
  instructions: string;
  input: Item[];
  tools?: Record<string, unknown>[];
  tool_choice?: unknown;
  reasoning?: { effort: "none" | "low" };
  max_output_tokens: number;
  max_tool_calls?: number;
  include?: string[];
  text?: { format: Record<string, unknown> };
  prompt_cache_key?: string;
  safety_identifier?: string;
  parallel_tool_calls?: boolean;
  store: false;
}

export type LunaEvent =
  | { type: "text"; delta: string }
  | { type: "search" } // the hosted web search started
  | { type: "done"; response: LunaResponse };

/** Everything the brain asks of OpenAI. The real one is luna.ts; tests pass a fake. */
export interface Luna {
  stream(req: LunaRequest, signal?: AbortSignal): AsyncIterable<LunaEvent>;
  complete(req: LunaRequest): Promise<LunaResponse>;
  embed(texts: string[]): Promise<number[][]>;
}

export interface ConciergeInput {
  context: ToolContext;
  text: string;
  images?: ChatImage[]; // photos with this message
  files?: ChatFile[]; // a PDF or text file with this message
  messageId?: string; // the user's saved message, so the turn's items are saved under it
  emit: (event: ConciergeEvent) => void;
  signal?: AbortSignal;
}

export interface ConciergeReply {
  text: string;
  cards: Card[];
  /** The turn's model-facing items, saved with the reply (see chats/store.ts). */
  items?: { user: Item[]; assistant: Item[] };
  memoryIds?: string[]; // the memories this reply drew on
  userMessageId?: string;
  runIds?: string[]; // background tasks this reply started
}

/** Anything that can answer a chat turn. The real one is the Luna assistant; tests use a fake. */
export type Concierge = (input: ConciergeInput) => Promise<ConciergeReply>;
