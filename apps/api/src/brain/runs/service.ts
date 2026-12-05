import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../../db/client";
import { type AgentRun, agentRuns } from "../../db/schema";
import type { JobQueue } from "../queue";
import { setRunStatus, TERMINAL } from "./events";

export const MAX_OPEN_TASKS = 3; // per person: a cost guard

/** Starting, reading and stopping background tasks. Owner-scoped. */
export function runService(db: Db, queue: JobQueue) {
  return {
    async start(
      userId: string,
      chatId: string,
      p: { goal: string; title: string },
    ): Promise<AgentRun | { error: string }> {
      const open = await db
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(and(eq(agentRuns.userId, userId), inArray(agentRuns.status, ["queued", "running"])));
      if (open.length >= MAX_OPEN_TASKS)
        return { error: "Three tasks are already running. Wait for one to finish, or cancel one." };
      const [run] = await db
        .insert(agentRuns)
        .values({
          userId,
          chatId,
          kind: "task",
          title: p.title.trim().slice(0, 100) || "Task",
          input: { goal: p.goal.slice(0, 4000) },
        })
        .returning();
      if (!run) return { error: "could not start the task" };
      await queue.send("agent.run", { runId: run.id }, { key: run.id });
      return run;
    },

    async get(userId: string, id: string): Promise<AgentRun | null> {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const [run] = await db
        .select()
        .from(agentRuns)
        .where(and(eq(agentRuns.id, id), eq(agentRuns.userId, userId)));
      return run ?? null;
    },

    async cancel(userId: string, id: string): Promise<AgentRun | null> {
      const run = await this.get(userId, id);
      if (!run) return null;
      if (!TERMINAL.includes(run.status)) await setRunStatus(db, id, "cancelled");
      return this.get(userId, id);
    },
  };
}

export type RunService = ReturnType<typeof runService>;
