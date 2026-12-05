import type { Hex } from "viem";
import type { QuoteBase } from "../jobs/types";

/** What the buyer asked for, as the form fills it in (checked before anything is paid). */
export interface BrowseTask {
  goal: string;
  startUrl: string;
  domains: string[]; // the only sites the browser may open (and be redirected to)
  data?: string; // details the buyer gives it to use (never passwords or card numbers)
  allowSubmit: boolean; // the buyer pre-approved submitting forms and sending messages
}

/** A quote the agent signed: what it will do, for how much, within which limits. */
export interface BrowseQuote extends QuoteBase, BrowseTask {
  sig?: Hex;
  feeUnits: string;
  summary: string;
}

/** An element of the page the model may act on, by ref. Never carries a password or card value. */
export interface PageElement {
  ref: string;
  tag: string;
  role: string;
  name: string;
  type?: string;
  value?: string;
  href?: string;
  checked?: boolean;
  disabled?: boolean;
  options?: string[];
  /** Pressing it sends something: a POST form, a message, an order. Needs approval. */
  submits: boolean;
  sensitive: boolean; // a password, card or one-time-code field: never typed into
  inView: boolean;
}

/** The facts about a page that the guardrails read (the model never sees these as authority). */
export interface PageFacts {
  url: string;
  title: string;
  text: string; // visible text, trimmed: untrusted
  hasPassword: boolean;
  hasCaptcha: boolean;
  hasCardField: boolean;
  elements: PageElement[];
}

/** One thing the model asked to do. */
export type BrowseAction =
  | { kind: "click"; ref: string }
  | { kind: "type"; ref: string; text: string }
  | { kind: "select"; ref: string; value: string }
  | { kind: "press"; key: string }
  | { kind: "scroll"; direction: "up" | "down" }
  | { kind: "navigate"; url: string }
  | { kind: "extract"; label: string; value: string }
  | { kind: "pointer"; action: PointerAction } // the computer tool's raw actions
  | { kind: "done"; success: boolean; result: string }
  | { kind: "handback"; reason: string };

export type PointerAction =
  | { type: "click" | "double_click"; x: number; y: number }
  | { type: "scroll"; x: number; y: number; dx: number; dy: number }
  | { type: "type"; text: string }
  | { type: "keypress"; keys: string[] }
  | { type: "move" | "drag" | "wait" | "screenshot" };

export type StepEvent =
  | { type: "status"; text: string }
  | { type: "step"; label: string; url?: string; shot?: boolean }
  | { type: "extract"; label: string; value: string }
  | { type: "blocked"; reason: string; kind: BlockKind }
  | { type: "approval_request"; id: string; what: string; url?: string; expiresAt?: number }
  | { type: "approval"; id: string; decision: "approved" | "declined" | "expired" | "pre-approved" }
  | { type: "result"; success: boolean; text: string }
  | { type: "error"; message: string };

/** Logged with a sequence number and a time; `shot` says a screenshot is kept for this step. */
export type LoggedEvent = StepEvent & { seq: number; at: number };

export type BlockKind =
  | "captcha"
  | "login"
  | "payment"
  | "off_domain"
  | "private_network"
  | "approval"
  | "limit"
  | "safety_check"
  | "needs_you"; // the model could not go on and said why

export interface BrowseResult {
  success: boolean;
  answer: string;
  findings: { label: string; value: string }[];
  steps: number;
  finalUrl?: string;
  stoppedFor?: { kind: BlockKind; reason: string }; // a hand-back: what stopped it
  tokens: number;
  resultHash: string; // sha256 of this record: what the delivery on Hedera commits to
}
