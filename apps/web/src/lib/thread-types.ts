import type { McpApproval, StandingAnswer } from "@app/shared";
import type { ChatMessage, ChatSummary } from "./api";
import type { MemoryEvent, RunRef } from "./brain";
import type { Attachment } from "./files";
import type { AnyCard } from "./files-card";
import type { Photo } from "./photos";
import type { StreamEvent } from "./stream";
import type { TurnInfo, TurnState } from "./turns";

/** The conversation's shapes (lib/thread.ts is the reducer over them). */

/** Where a user message stands: on its way, waiting (on the server, or here when it has no queue), answered. */
export type SendState = TurnState | "sending" | "held";

export interface ChatItem {
  id: string; // the saved message's id, or a local one until it's saved
  uid: string; // the React key: stays put when a draft is saved under its real id
  role: "user" | "assistant";
  text: string;
  cards: AnyCard[];
  at?: string; // ISO time it was written
  key?: string; // its turn: a message and its reply share one
  files?: string[]; // names of files sent with a user message
  send?: {
    state: SendState;
    turnId?: string;
    position?: number;
    cancelling?: boolean;
    unsent?: boolean; // it never reached the server (offline, refused)
  };
  proactive?: boolean; // the assistant wrote first (a reminder, a follow-up, a finished task)
  streaming?: boolean;
  status?: { label: string; detail?: string }; // what it's doing right now
  thinking?: string; // its reasoning summary, as it streams
  thinkingFrom?: number; // when thinking started (ms)
  thinkingFor?: number; // how long it thought before writing (ms)
  memories?: MemoryEvent[]; // notes saved or forgotten in this reply
  runs?: RunRef[]; // background tasks this reply started
  suggestions?: string[]; // follow-ups to tap
  stopping?: boolean;
  stopped?: boolean;
  pendingSave?: boolean; // the stream dropped (old server): the saved reply shows up later
  error?: string;
  retryable?: boolean;
}

export type ThreadAction =
  | { type: "loaded"; messages: ChatMessage[] }
  | {
      type: "sent";
      key: string;
      text: string;
      cards: AnyCard[];
      files: string[];
      at: string;
      queue: "none" | "server" | "local";
    }
  | { type: "started"; key: string; at: string }
  | { type: "events"; key: string; events: StreamEvent[]; now: number }
  | { type: "failed"; key: string; message: string; retryable: boolean }
  | { type: "dropped"; key: string }
  | { type: "removed"; key: string }
  | { type: "cancelling"; key: string }
  | { type: "stopping"; key: string; on: boolean }
  | { type: "resumed"; key: string; turn: TurnInfo; at: string }
  | { type: "settled"; key: string; state: TurnState }
  | { type: "batch"; actions: ThreadAction[] };

/** What a message was sent with: kept to send it later (held here) or again (Try again). */
export interface Payload extends CardAnswer {
  text: string;
  photos: Photo[];
  files: Attachment[];
}

/** An answer to a card, sent with the message: the server writes its words. */
export interface CardAnswer {
  mcpApproval?: McpApproval; // Approve / Decline on a connected tool's card
  standingOrder?: StandingAnswer; // Start / Not now on a standing order card
}

/** GET /chats/:id: the chat and its saved messages. */
export type Saved = ChatSummary & { messages: ChatMessage[] };
