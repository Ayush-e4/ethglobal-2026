import type { FormValue } from "@app/shared";

/** A2A v0.3 (a2a-protocol.org/v0.3.0/specification) types, only what this server speaks. */
export type TaskState =
  | "submitted"
  | "working"
  | "input-required"
  | "completed"
  | "canceled"
  | "failed"
  | "rejected"
  | "auth-required"
  | "unknown";

export type Part =
  | { kind: "text"; text: string; metadata?: Record<string, unknown> }
  | { kind: "data"; data: Record<string, unknown>; metadata?: Record<string, unknown> };

export interface Message {
  kind: "message";
  messageId: string;
  role: "user" | "agent";
  parts: Part[];
  taskId?: string;
  contextId?: string;
  metadata?: Record<string, unknown>;
  extensions?: string[];
}

export interface Artifact {
  artifactId: string;
  name?: string;
  description?: string;
  parts: Part[];
  metadata?: Record<string, unknown>;
}

export interface Task {
  kind: "task";
  id: string;
  contextId: string;
  status: { state: TaskState; message?: Message; timestamp: string };
  artifacts?: Artifact[];
  history?: Message[];
  metadata?: Record<string, unknown>;
}

/** What the agent keeps for one task (the A2A Task, plus what it needs to carry on). */
export interface TaskRecord {
  task: Task;
  kind: "booking" | "lookup";
  input: Record<string, FormValue>;
  guest?: Record<string, unknown>;
  replyTo?: string; // the buyer's sealing key, when it sent its input sealed
  quoteKey?: string;
  escrowId?: string;
  /** Waiting for the buyer's x402 payment (the terms in `task.metadata`). */
  awaitingPayment?: boolean;
}

/** JSON-RPC 2.0 + the A2A error codes (spec section 8). */
export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  taskNotFound: -32001,
  taskNotCancelable: -32002,
  pushNotSupported: -32003,
  unsupportedOperation: -32004,
  contentTypeNotSupported: -32005,
  invalidAgentResponse: -32006,
  extendedCardNotConfigured: -32007,
} as const;

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** The a2a-x402 extension (github.com/google-agentic-commerce/a2a-x402, spec v0.1). */
export const X402_EXTENSION = "https://github.com/google-a2a/a2a-x402/v0.1";
export const X402 = {
  status: "x402.payment.status",
  required: "x402.payment.required",
  payload: "x402.payment.payload",
  receipts: "x402.payment.receipts",
  error: "x402.payment.error",
} as const;
export type PaymentStatus =
  | "payment-required"
  | "payment-submitted"
  | "payment-rejected"
  | "payment-verified"
  | "payment-completed"
  | "payment-failed";
