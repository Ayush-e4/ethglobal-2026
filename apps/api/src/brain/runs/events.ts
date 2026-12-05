import { and, asc, eq, gt, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { agentRuns, type RunStatus, runEvents } from "../../db/schema";

export type RunEventType = (typeof runEvents.$inferSelect)["type"];

/**
 * Adds one event to a run's log and wakes anyone streaming it (`pg_notify('run:<id>', seq)`).
 * The seq counts up from 1 per run, so a reader can resume after the last one it saw.
 */
export async function emitRunEvent(
  db: Db,
  runId: string,
  type: RunEventType,
  payload: Record<string, unknown>,
): Promise<number> {
  const [row] = await db
    .insert(runEvents)
    .values({
      runId,
      type,
      payload,
      seq: sql`(select coalesce(max(seq), 0) + 1 from run_events where run_id = ${runId})`,
    })
    .returning({ seq: runEvents.seq });
  const seq = row?.seq ?? 0;
  await db.execute(sql`select pg_notify(${`run:${runId}`}, ${String(seq)})`).catch(() => {});
  return seq;
}

export const TERMINAL: RunStatus[] = ["succeeded", "failed", "cancelled"];

export function eventsAfter(db: Db, runId: string, seq: number) {
  return db
    .select()
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), gt(runEvents.seq, seq)))
    .orderBy(asc(runEvents.seq));
}

export async function setRunStatus(
  db: Db,
  runId: string,
  status: RunStatus,
  patch: Partial<typeof agentRuns.$inferInsert> = {},
) {
  const now = new Date();
  await db
    .update(agentRuns)
    .set({
      status,
      ...(status === "running" ? { startedAt: now } : {}),
      ...(TERMINAL.includes(status) ? { finishedAt: now } : {}),
      ...patch,
    })
    .where(eq(agentRuns.id, runId));
  await emitRunEvent(db, runId, "status", { status });
}
