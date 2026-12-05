import { and, eq, lt } from "drizzle-orm";
import { standingOrders } from "../../db/schema";
import type { StandingDeps } from "./tick";

/**
 * Active orders whose due tick is more than two minutes late get their job queued again (the same
 * key as the original, so a waiting job isn't doubled). Safe to repeat: a tick pays only once it
 * claims its due time, and a job for a time already claimed finds it stale.
 */
export async function sweepStanding(d: StandingDeps): Promise<number> {
  const now = (d.now ?? (() => new Date()))();
  const late = await d.db
    .select({ id: standingOrders.id, at: standingOrders.nextRunAt })
    .from(standingOrders)
    .where(
      and(
        eq(standingOrders.status, "active"),
        lt(standingOrders.nextRunAt, new Date(now.getTime() - 2 * 60_000)),
      ),
    )
    .limit(100);
  for (const o of late)
    if (o.at)
      await d.queue.send(
        "standing.tick",
        { orderId: o.id, at: o.at.toISOString() },
        { key: `${o.id}:${o.at.getTime()}` },
      );
  return late.length;
}
