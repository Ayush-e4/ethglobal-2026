import { randomBytes } from "node:crypto";
import type { JobLog } from "./steps";

export type Decision = "approved" | "declined" | "expired";

interface Pending {
  what: string;
  resolve: (d: Decision) => void;
  timer: NodeJS.Timeout;
}

/**
 * Asks the buyer before the browser submits a form or sends a message, and waits for the answer
 * (the buyer's signed reply, checked in the route). No answer in time counts as no: the job is
 * handed back instead of going ahead.
 */
export class Approvals {
  private readonly pending = new Map<string, Map<string, Pending>>();

  ask(jobId: string, what: string, seconds: number, log: JobLog): Promise<Decision> {
    const id = randomBytes(6).toString("hex");
    log.add({ type: "approval_request", id, what });
    return new Promise((resolve) => {
      const done = (d: Decision) => {
        clearTimeout(timer);
        this.pending.get(jobId)?.delete(id);
        log.add({ type: "approval", id, decision: d });
        resolve(d);
      };
      const timer = setTimeout(() => done("expired"), seconds * 1000);
      const jobs = this.pending.get(jobId) ?? new Map<string, Pending>();
      jobs.set(id, { what, resolve: done, timer });
      this.pending.set(jobId, jobs);
    });
  }

  /** The buyer's answer. False if nothing is waiting under that id (already answered or expired). */
  answer(jobId: string, id: string, approve: boolean): boolean {
    const p = this.pending.get(jobId)?.get(id);
    if (!p) return false;
    p.resolve(approve ? "approved" : "declined");
    return true;
  }

  /** Any question waiting for an answer (for tests, and the demo). */
  firstWaiting(): { job: string; id: string; what: string } | null {
    for (const [job, qs] of this.pending)
      for (const [id, p] of qs) return { job, id, what: p.what };
    return null;
  }

  waiting(jobId: string): { id: string; what: string }[] {
    return [...(this.pending.get(jobId) ?? [])].map(([id, p]) => ({ id, what: p.what }));
  }
}
