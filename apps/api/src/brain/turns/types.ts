import type { ChatFile, ChatImage, ConciergeEvent, McpApproval, StandingAnswer } from "@app/shared";
import type { User } from "../../db/schema";
import type { ConciergeReply } from "../types";
import type { TurnLog } from "./log";

/** A turn is one reply to one user message (docs/chat-protocol.md). */
export type TurnState = "queued" | "running" | "done" | "stopped" | "error";
export type FinalState = "done" | "stopped" | "error";
export const isFinal = (s: TurnState): s is FinalState =>
  s === "done" || s === "stopped" || s === "error";

export type TurnEvent = Extract<ConciergeEvent, { type: "turn" }>;

/** One event in a turn's log: its number (1..n) and its SSE `data:` JSON, made once. */
export interface Logged {
  seq: number;
  event: ConciergeEvent;
  json: string;
}

/** How a turn ended, for whoever started it (the web's nudge, Telegram's delivery). */
export interface TurnOutcome {
  state: FinalState;
  reply?: ConciergeReply; // what was saved: the reply, or what was written before a stop
  messageId?: string; // the saved assistant message (reply, note, or the apology)
  watched: boolean; // someone was following the turn live when it ended
}

/** A turn as `GET /chats/:id/turns` shows it. */
export interface TurnView {
  id: string;
  messageId: string;
  state: TurnState;
  position?: number;
  lastSeq: number;
}

/** What starts a turn: the message, and how to save it (once, however often it's retried). */
export interface TurnRequest {
  user: User;
  chatId: string;
  text: string;
  images?: ChatImage[];
  files?: ChatFile[];
  clientId?: string; // the client's id for this send: a retry attaches to the same turn
  mcpApproval?: McpApproval; // an answer to an `mcp_approval` card (checked by the route)
  standingOrder?: StandingAnswer; // Start / Not now on a `standing_order` card (checked too)
  save: () => Promise<{ id: string }>;
}

/** A turn, as routes and Telegram see it. */
export interface Turn {
  readonly id: string;
  readonly chatId: string;
  readonly messageId?: string;
  readonly state: TurnState;
  readonly position?: number; // place in the chat's queue while queued, 1 = next
  readonly log: TurnLog;
  readonly finished: Promise<TurnOutcome>;
}

/** Saved for a queued turn that was stopped, and appended to a reply stopped mid-way. */
export const NOT_ANSWERED = "Not answered (stopped).";
export const STOPPED = "(stopped)";
export const SORRY = "Sorry, something went wrong. Please try again.";
export const ERROR_MESSAGE = "Something went wrong. Please try again.";

/**
 * Bounds on what the API process keeps (docs/chat-protocol.md). A long reply streams a few
 * thousand text deltas (six rounds of up to 1200 tokens), so a turn's log holds 10,000 events.
 */
export interface TurnLimits {
  logEvents: number; // per turn
  logBytes: number; // per turn
  retainMs: number; // a finished turn stays resumable this long
  maxTurnMs: number; // a turn running longer is stopped (safely)…
  stopGraceMs: number; // …and if it still hasn't returned this much later, the queue moves on
  maxEnded: number; // finished turns kept at most, across all chats
  maxEndedBytes: number; // and their logs' size at most
  stopWaitMs: number; // how long POST …/stop waits for a running turn to stop
}

export const TURN_LIMITS: TurnLimits = {
  logEvents: 10_000,
  logBytes: 2_000_000,
  retainMs: 10 * 60_000,
  maxTurnMs: 8 * 60_000,
  stopGraceMs: 60_000,
  maxEnded: 500,
  maxEndedBytes: 64_000_000,
  stopWaitMs: 3_000,
};
