import type postgres from "postgres";
import type { RunBus } from "./routes/runs";

/** Run events wake streams through Postgres LISTEN/NOTIFY, on the channel `run:<id>`. */
export function pgRunBus(sql: postgres.Sql): RunBus {
  return {
    async subscribe(runId, onEvent) {
      const sub = await sql.listen(`run:${runId}`, onEvent);
      return () => void sub.unlisten().catch(() => {});
    },
  };
}
