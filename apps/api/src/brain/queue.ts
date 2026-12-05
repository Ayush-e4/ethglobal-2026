/** The background jobs. Each name has one handler, started in the API process. */
export const QUEUES = [
  "memory.extract",
  "chat.summarize",
  "agent.run",
  "followup.fire",
  "watch.check",
  "standing.tick",
] as const;
export type QueueName = (typeof QUEUES)[number];

export interface SendOptions {
  delaySeconds?: number;
  /** At most one waiting job per name and key: a second send while one waits is dropped. */
  key?: string;
}

/** A small queue interface: pg-boss in production (pgboss.ts), an in-memory fake in tests. */
export interface JobQueue {
  send(name: QueueName, data: Record<string, unknown>, o?: SendOptions): Promise<void>;
  work(name: QueueName, handler: (data: Record<string, unknown>) => Promise<void>): Promise<void>;
}

/** A queue that keeps jobs until `drain()` runs them (ignoring delays). For tests. */
export function memoryQueue() {
  const handlers = new Map<QueueName, (d: Record<string, unknown>) => Promise<void>>();
  const jobs: { name: QueueName; data: Record<string, unknown>; o: SendOptions }[] = [];
  const queue: JobQueue = {
    async send(name, data, o = {}) {
      if (o.key && jobs.some((j) => j.name === name && j.o.key === o.key)) return;
      jobs.push({ name, data, o });
    },
    async work(name, handler) {
      handlers.set(name, handler);
    },
  };
  return {
    queue,
    jobs,
    /** Runs waiting jobs (and any they add) until none are left. */
    async drain(only?: QueueName) {
      for (let guard = 0; guard < 50; guard++) {
        const i = jobs.findIndex((j) => !only || j.name === only);
        if (i < 0) return;
        const [job] = jobs.splice(i, 1);
        if (job) await handlers.get(job.name)?.(job.data);
      }
    },
  };
}

/** A queue that drops jobs: the fallback when pg-boss can't start, so chat keeps working. */
export const offQueue: JobQueue = {
  async send() {},
  async work() {},
};
