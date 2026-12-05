import type {
  Card,
  ChatFile,
  ChatImage,
  ConciergeEvent,
  McpApproval,
  StandingAnswer,
} from "@app/shared";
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
  // `summary: "auto"` streams the reasoning summary (the app's "Thinking: …" line).
  reasoning?: { effort: "none" | "low"; summary?: "auto" };
  max_output_tokens: number;
  max_tool_calls?: number;
  include?: string[];
  text?: { format?: Record<string, unknown>; verbosity?: "low" | "medium" | "high" };
  prompt_cache_key?: string;
  safety_identifier?: string;
  parallel_tool_calls?: boolean;
  truncation?: "auto" | "disabled";
  store: false;
}

export type LunaEvent =
  | { type: "text"; delta: string }
  | { type: "thinking"; delta: string } // reasoning summary text
  | { type: "search"; detail?: string } // the hosted web search started, or its query is known
  | { type: "code" } // the hosted code interpreter started
  | { type: "mcp"; server: string; tool?: string } // a tool on the person's MCP server (no tool: listing them)
  | { type: "done"; response: LunaResponse };

/** A file the code interpreter made, fetched from its container (which expires ~20 min idle). */
export interface ContainerFile {
  bytes: Uint8Array;
}

/** Everything the brain asks of OpenAI. The real one is luna.ts; tests pass a fake. */
export interface Luna {
  stream(req: LunaRequest, signal?: AbortSignal): AsyncIterable<LunaEvent>;
  complete(req: LunaRequest): Promise<LunaResponse>;
  embed(texts: string[]): Promise<number[][]>;
  /** null when the file or its container is gone. Optional: fakes may leave it out. */
  containerFile?(containerId: string, fileId: string): Promise<ContainerFile | null>;
}

export interface ConciergeInput {
  context: ToolContext;
  text: string;
  images?: ChatImage[]; // photos with this message
  files?: ChatFile[]; // a PDF or text file with this message
  messageId?: string; // the user's saved message, so the turn's items are saved under it
  /** The person answered an `mcp_approval` card (already checked to be pending): this turn sends
   * the answer to the model instead of a message (docs/mcp-tools.md). */
  mcpApproval?: McpApproval;
  /** Start / Not now on a standing order card (checked by the route): answered without the model. */
  standingOrder?: StandingAnswer;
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
  suggestions?: string[]; // follow-ups offered at the end (also emitted as a `suggestions` event)
  /** Absent when the reply finished normally. "stopped": the person pressed Stop (text ends in
   * "(stopped)"); "error": the model failed part-way and the text so far is kept, with a note. */
  ended?: "stopped" | "error";
}

/** Anything that can answer a chat turn. The real one is the Luna assistant; tests use a fake. */
export type Concierge = (input: ConciergeInput) => Promise<ConciergeReply>;
