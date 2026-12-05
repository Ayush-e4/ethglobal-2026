import type { ConciergeEvent } from "@app/shared";
import type { ToolDeps } from "../concierge/tool-types";
import type { Db } from "../db/client";
import type { User } from "../db/schema";
import type { BrainLimits } from "./config";
import type { LoopStore } from "./loops/store";
import type { McpStore } from "./mcp/store";
import type { MemoryStore } from "./memory/store";
import type { JobQueue } from "./queue";
import type { RunService } from "./runs/service";
import type { StandingStore } from "./standing/store";
import type { StandingDeps } from "./standing/tick";
import type { Luna } from "./types";

/** Everything the assistant is built from. */
export interface BrainDeps {
  db: Db;
  luna: Luna;
  limits: BrainLimits;
  market: ToolDeps; // the market tools' own dependencies
  queue: JobQueue;
  memories: MemoryStore;
  loops: LoopStore;
  runs: RunService;
  mcp?: McpStore; // the person's own MCP servers (docs/mcp-tools.md)
  standing?: { deps: StandingDeps; store: StandingStore }; // docs/standing-orders.md
  log: (line: string) => void;
  now?: () => Date;
}

/** What one turn knows while it runs: who, where, and what it has read so far. */
export interface Turn {
  user: User;
  chatId: string;
  messageId?: string;
  emit: (event: ConciergeEvent) => void;
  memoryOn: boolean;
  /** Web pages, search results, files and agent answers: third-party text. */
  untrusted: boolean;
  /** The web or a file was read this turn: nothing may spend money. */
  readWeb: boolean;
  /** Bids were asked for this turn: none of them may be hired until the person chooses. */
  quoted?: boolean;
  runIds: string[];
}
