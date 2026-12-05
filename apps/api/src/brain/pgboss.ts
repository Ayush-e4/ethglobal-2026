import { PgBoss } from "pg-boss";
import { type JobQueue, QUEUES } from "./queue";

/**
 * pg-boss in its own `pgboss` schema, on its own small connection pool (its bundled `pg` driver).
 * Not over our postgres-js pool: pg-boss runs BEGIN ... COMMIT in plain queries, which postgres-js
 * refuses on a shared pool (UNSAFE_TRANSACTION). `short` queues keep one waiting job per key,
 * which is what debouncing needs.
 */
export async function pgBossQueue(
  connectionString: string,
  log: (line: string) => void,
): Promise<JobQueue> {
  const boss = new PgBoss({ connectionString, schema: "pgboss", max: 3 });
  boss.on("error", (err) => log(`pg-boss: ${String(err).slice(0, 200)}`));
  await boss.start();
  for (const name of QUEUES) await boss.createQueue(name, { policy: "short", retryLimit: 2 });
  return {
    async send(name, data, o = {}) {
      await boss.send(name, data, {
        ...(o.delaySeconds ? { startAfter: Math.ceil(o.delaySeconds) } : {}),
        ...(o.key ? { singletonKey: o.key } : {}),
      });
    },
    async work(name, handler) {
      await boss.work(name, async (jobs) => {
        for (const job of jobs) await handler((job.data ?? {}) as Record<string, unknown>);
      });
    },
  };
}
