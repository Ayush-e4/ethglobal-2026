import { aadFor, openJson, sealJson } from "@app/seal";
import { type AgentSealing, REPLY_KEY } from "../sealing";
import { data } from "./protocol";
import type { Message, Part } from "./types";

/**
 * Sealed input over A2A (docs/sealed-jobs.md). A user message may carry a data part
 * `{"sealed": <envelope>}`: an envelope of `{input, guest?, replyTo}` sealed to this agent
 * (context `a2a|<agent>`). It is opened here and the message carries the plain fields on from
 * there, in process; the stored history keeps the envelope, never the fields. What the agent sends
 * back that is private (the offer, an answer) is sealed to `replyTo`, bound to the task.
 */
export function openSealedMessage(
  sealing: AgentSealing | undefined,
  m: Message,
): { message: Message; replyTo?: string } | { error: string } | null {
  const i = m.parts.findIndex((p) => p.kind === "data" && "sealed" in p.data);
  if (i < 0) return null;
  if (!sealing) return { error: "this agent takes no sealed input" };
  const env = (m.parts[i] as Extract<Part, { kind: "data" }>).data.sealed;
  try {
    const p = openJson<{ input?: Record<string, unknown>; guest?: unknown; replyTo?: unknown }>(
      sealing.secretKey,
      env as never,
      aadFor("a2a", sealing.address),
    );
    if (!p.input || typeof p.input !== "object") throw new Error("no input");
    const replyTo =
      typeof p.replyTo === "string" && REPLY_KEY.test(p.replyTo) ? p.replyTo : undefined;
    const fields = { ...p.input, ...(p.guest ? { guest: p.guest } : {}) };
    const parts = m.parts.map((x, j) => (j === i ? data(fields) : x));
    return { message: { ...m, parts }, ...(replyTo ? { replyTo } : {}) };
  } catch {
    return { error: "that sealed input could not be opened" };
  }
}

/** A private part for the buyer, sealed to its key and bound to the task. */
export const sealedPart = (
  sealing: AgentSealing | undefined,
  replyTo: string | undefined,
  taskId: string,
  what: Record<string, unknown>,
): Part | null =>
  sealing && replyTo
    ? data({ sealed: sealJson(replyTo, what, aadFor("a2a-result", sealing.address, taskId)) })
    : null;
