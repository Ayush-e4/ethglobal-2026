import { randomUUID } from "node:crypto";
import { type Message, type Part, RpcError, type Task, type TaskState } from "./types";

export const now = () => new Date().toISOString();

export const text = (t: string): Part => ({ kind: "text", text: t });
export const data = (d: Record<string, unknown>): Part => ({ kind: "data", data: d });

/** An agent message (the words a status carries). */
export function agentMessage(task: Pick<Task, "id" | "contextId">, parts: Part[], meta = {}) {
  return {
    kind: "message",
    messageId: randomUUID(),
    role: "agent",
    parts,
    taskId: task.id,
    contextId: task.contextId,
    ...(Object.keys(meta).length ? { metadata: meta } : {}),
  } satisfies Message;
}

/** A task's new state, with an optional message and metadata merged into the task's. */
export function setStatus(
  task: Task,
  state: TaskState,
  parts?: Part[],
  meta: Record<string, unknown> = {},
): Task {
  return {
    ...task,
    status: {
      state,
      timestamp: now(),
      ...(parts ? { message: agentMessage(task, parts, meta) } : {}),
    },
    metadata: { ...task.metadata, ...meta },
  };
}

export function newTask(contextId?: string): Task {
  return {
    kind: "task",
    id: randomUUID(),
    contextId: contextId ?? randomUUID(),
    status: { state: "submitted", timestamp: now() },
    history: [],
  };
}

export const isTerminal = (s: TaskState) =>
  ["completed", "canceled", "failed", "rejected"].includes(s);

/** Validates a message/send message: role, parts and ids as the spec has them. */
export function asMessage(m: unknown): Message {
  const x = m as Partial<Message> | null;
  const bad = (why: string): never => {
    throw new RpcError(-32602, `invalid params: message ${why}`);
  };
  if (!x || typeof x !== "object") return bad("is required");
  if (x.role !== "user" && x.role !== "agent") bad('role must be "user" or "agent"');
  if (typeof x.messageId !== "string" || !x.messageId) bad("needs a messageId");
  if (!Array.isArray(x.parts) || x.parts.length === 0) bad("needs at least one part");
  for (const p of x.parts as Part[]) {
    const ok =
      (p?.kind === "text" && typeof p.text === "string") ||
      (p?.kind === "data" && p.data && typeof p.data === "object" && !Array.isArray(p.data));
    if (!ok) throw new RpcError(-32005, "only text and data parts are supported");
  }
  return { ...(x as Message), kind: "message" };
}

/** The plain text of a message, and the merged fields of its data parts. */
export function readMessage(m: Message) {
  const words = m.parts.flatMap((p) => (p.kind === "text" ? [p.text.trim()] : [])).join(" ");
  const fields = Object.assign(
    {},
    ...m.parts.flatMap((p) => (p.kind === "data" ? [p.data] : [])),
  ) as Record<string, unknown>;
  return { words: words.trim(), fields };
}
