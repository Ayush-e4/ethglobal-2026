import type { LiveEvent } from "@app/shared";
import type { Db } from "../db/client";
import type { Net } from "./links";

/** What every source of events gets: the database, which chat, where proof links point. */
export interface LiveCtx {
  db: Db;
  chatId: string;
  net: Net;
  /** The escrow contract's address, for a link to what holds the money. */
  registry?: string;
  now: Date;
}

/**
 * One source of a chat's events (hires, tool calls, background runs, ...). Sources are
 * independent and return a snapshot; the builder merges and orders them. Another part of the
 * system (an agent that hires agents) slots in by adding a source: see sources.ts.
 */
export type LiveSource = (ctx: LiveCtx) => Promise<LiveEvent[]>;
