import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { agentRuns, type Message } from "../db/schema";

/**
 * A chat's messages as the app reads them: plus `proactive` (we sent it unprompted) and `runs`
 * (the background tasks tied to a message), so task cards survive a reload. A task is tied to
 * the reply that started it, and to the message that reported its result.
 */
export async function runViews(db: Db, chatId: string, rows: Message[]) {
  const runs = await db.select().from(agentRuns).where(eq(agentRuns.chatId, chatId));
  return rows.map((m) => {
    const mine = runs.filter(
      (r) => (r.input as { messageId?: string } | null)?.messageId === m.id || r.id === m.runId,
    );
    return {
      ...m,
      proactive: m.followup,
      ...(mine.length
        ? { runs: mine.map((r) => ({ id: r.id, title: r.title, status: r.status })) }
        : {}),
    };
  });
}
