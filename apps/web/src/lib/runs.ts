import type { RunEvent, RunStatus, RunView } from "./brain";

/** What a task card shows: where it is, the steps so far, and how it ended. */
export interface RunState {
  status: RunStatus;
  steps: { seq: number; label: string }[];
  result: string | null;
  error: string | null;
}

export const emptyRun = (status: RunStatus = "queued"): RunState => ({
  status,
  steps: [],
  result: null,
  error: null,
});

export const isFinished = (s: RunStatus) =>
  s === "succeeded" || s === "failed" || s === "cancelled";

const RUN_STATUSES = ["queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"];
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The words for a step, from whichever field the worker filled in. */
const labelOf = (p: Record<string, unknown>) =>
  text(p.label) ?? text(p.text) ?? text(p.title) ?? text(p.message) ?? text(p.name);

/** A result stored as text, or as an object with the text in it. */
export function resultText(output: unknown): string | null {
  if (typeof output === "string") return text(output);
  if (output && typeof output === "object") {
    const o = output as Record<string, unknown>;
    return text(o.text) ?? text(o.summary) ?? text(o.result) ?? text(o.message);
  }
  return null;
}

/** Folds one live event into the card. Events seen before (a reconnect replays them) are ignored. */
export function applyRunEvent(state: RunState, ev: RunEvent): RunState {
  if (state.steps.some((s) => s.seq === ev.seq)) return state;
  const p = ev.payload ?? {};
  const label = labelOf(p);
  const next = { ...state };
  if (ev.type === "status" && typeof p.status === "string" && RUN_STATUSES.includes(p.status))
    next.status = p.status as RunStatus;
  else if (ev.type === "message") next.result = text(p.text) ?? label ?? state.result;
  else if (ev.type === "error") {
    next.error = label ?? "Something went wrong.";
    next.status = "failed";
  } else if (ev.type === "step" || ev.type === "tool_call" || ev.type === "approval_request") {
    if (label) next.steps = [...state.steps, { seq: ev.seq, label }];
    if (ev.type === "approval_request") next.status = "awaiting_approval";
  }
  return next;
}

/** The card's starting point from GET /runs/:id (what happened before it was opened). */
export function fromRunView(v: RunView): RunState {
  return {
    status: v.status,
    steps: [],
    result: resultText(v.output),
    error: v.error ? (resultText(v.error) ?? "It didn't finish.") : null,
  };
}

/** One SSE `data:` line as an event, or null when it isn't one. */
export function parseRunEvent(data: string): RunEvent | null {
  try {
    const e = JSON.parse(data) as Partial<RunEvent>;
    if (typeof e.seq !== "number" || typeof e.type !== "string") return null;
    return { seq: e.seq, type: e.type, payload: e.payload ?? {} } as RunEvent;
  } catch {
    return null;
  }
}
