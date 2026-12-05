import type { LiveEvent, LiveState } from "@app/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import { agentRuns, runEvents } from "../db/schema";
import { ASSISTANT } from "./actors";
import type { LiveSource } from "./types";

const STATE: Record<string, LiveState> = {
  queued: "now",
  running: "now",
  awaiting_approval: "now",
  succeeded: "done",
  failed: "bad",
  cancelled: "bad",
};
const words = (p: Record<string, unknown>) => {
  for (const k of ["label", "title", "text", "message", "name"]) {
    const v = p[k];
    if (typeof v === "string" && v.trim()) return v.replace(/\s+/g, " ").trim().slice(0, 120);
  }
  return null;
};

/** The chat's background tasks: each one, and the steps it has taken so far. */
export const runEvent: LiveSource = async ({ db, chatId }) => {
  const runs = await db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.chatId, chatId))
    .orderBy(asc(agentRuns.createdAt))
    .limit(20);
  if (!runs.length) return [];
  const steps = await db
    .select()
    .from(runEvents)
    .where(
      and(
        inArray(
          runEvents.runId,
          runs.map((r) => r.id),
        ),
        inArray(runEvents.type, ["step", "tool_call", "error"]),
      ),
    )
    .orderBy(asc(runEvents.id))
    .limit(200);
  const out: LiveEvent[] = [];
  for (const r of runs) {
    const id = `run:${r.id}`;
    out.push({
      id,
      at: (r.startedAt ?? r.createdAt).toISOString(),
      kind: "run",
      state: STATE[r.status] ?? "now",
      actor: ASSISTANT,
      label: `Background task: ${r.title}`,
      detail: {
        queued: "Waiting to start",
        running: "Working on it",
        awaiting_approval: "Needs your OK",
        succeeded: "Finished",
        failed: "Didn't finish",
        cancelled: "Stopped",
      }[r.status],
      proofs: [],
    });
    for (const s of steps.filter((s) => s.runId === r.id)) {
      const search = s.type === "tool_call" && s.payload.name === "web_search";
      const text = search ? "Searched the web" : words(s.payload);
      if (!text) continue;
      out.push({
        id: `${id}:${s.seq}`,
        at: s.createdAt.toISOString(),
        kind: "run",
        state: s.type === "error" ? "bad" : "done",
        actor: ASSISTANT,
        label: text,
        parent: id,
        proofs: [],
      });
    }
  }
  return out;
};
