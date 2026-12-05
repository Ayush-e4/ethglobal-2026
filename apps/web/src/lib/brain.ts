/**
 * What the brain's API sends (docs/brain.md, "API additions"): memories, settings, reminders and
 * watches, background runs, and the extra chat events. Mirrors the spec; reconciled with the
 * shared types when the backend merges.
 */

/** A saved note about the person: one short third-person statement. */
export interface MemoryView {
  id: string;
  kind: "fact" | "preference" | "instruction" | "event";
  subject: "self" | "other";
  subjectName: string | null;
  content: string;
  tags: string[];
  source: "explicit" | "inferred" | "user_edit"; // said outright, worked out, or edited by hand
  status: "active" | "pending_confirm" | "superseded" | "deleted";
  pinned: boolean;
  createdAt: string; // when it was learned
  updatedAt: string;
  lastUsedAt: string | null;
}

export type MemoryMode = "on" | "paused" | "off";
export type ProactiveLevel = "off" | "low" | "normal";

/** GET/PUT /settings. `timezone` is null until the browser reports one: there is no default. */
export interface BrainSettings {
  memoryMode: MemoryMode;
  proactiveLevel: ProactiveLevel;
  quietStart: string | null; // "22:00" in the person's timezone
  quietEnd: string | null; // "07:00"
  timezone: string | null; // IANA name, e.g. "Asia/Kolkata"
  customInstructions: string;
}

/** A reminder, a page being watched, or a promise to come back to something. */
export interface LoopView {
  id: string;
  kind: "reminder" | "watch" | "commitment" | "unfinished";
  title: string;
  detail: string | null;
  status: "open" | "snoozed" | "done" | "dismissed" | "expired";
  dueAt: string | null;
  nextCheckAt: string | null;
  rrule: string | null; // repeats, e.g. "FREQ=WEEKLY"
  chatId: string | null;
  createdAt: string;
}

export type LoopAction = "done" | "snooze" | "cancel";

export type RunStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled";

/** The `run` chat event, and the start of a task card. */
export interface RunRef {
  id: string;
  title: string;
  status: RunStatus;
}

/** GET /runs/:id: a run as it stands (the result is `output`, once there is one). */
export interface RunView extends RunRef {
  output: unknown;
  error: unknown;
  stepCount: number;
}

/** One line of a run's live log, from GET /runs/:id/events (SSE, `id:` is `seq`). */
export interface RunEvent {
  seq: number;
  type:
    | "status"
    | "step"
    | "tool_call"
    | "tool_result"
    | "screenshot"
    | "approval_request"
    | "message"
    | "error";
  payload: Record<string, unknown>;
}

/** The `memory` chat event: a note saved, changed or forgotten during this reply. */
export interface MemoryEvent {
  type: "memory";
  op: "add" | "update" | "supersede" | "delete" | "restore";
  id: string;
  content: string;
}
export interface RunChatEvent extends RunRef {
  type: "run";
}

/** A file sent with a message (a PDF or plain text), base64 like the photos. */
export interface ChatFile {
  name: string;
  mediaType: string;
  data: string;
}
