import { type Ctx, HASHSCAN, pay } from "./flow";
import { call } from "./payment";
import { data, setStatus, text } from "./protocol";
import { type TaskRecord, type TaskState, X402 } from "./types";

const STATES: Record<string, TaskState> = {
  held: "working",
  booking: "working",
  delivered: "completed",
  refunded: "failed",
  failed: "failed",
  cancelled: "canceled",
};

/**
 * Where a paid booking is now, from the agent's own job record (GET /jobs/:id): working until
 * delivered, then completed with an artifact (the result in text, the delivery transaction).
 */
export async function refresh(c: Ctx, rec: TaskRecord): Promise<TaskRecord> {
  if (rec.kind !== "booking" || !rec.escrowId || rec.task.status.state !== "working") return rec;
  const r = await call(c.app, c.origin, "GET", `/jobs/${rec.escrowId}`);
  const job = r.json as {
    status?: string;
    result?: string;
    sealed?: unknown; // what the job delivered, sealed to the buyer's key
    confirmation?: string;
    reference?: string;
    bookingId?: string;
    deliveredTx?: string;
    refundTx?: string;
    note?: string;
  } | null;
  const state = STATES[job?.status ?? ""];
  if (r.status !== 200 || !job || !state) return rec;
  const keep = { ...rec.task.metadata, jobStatus: job.status };
  if (state === "working") {
    return { ...rec, task: { ...rec.task, metadata: keep } };
  }
  const tx = job.deliveredTx ? `${HASHSCAN(c)}/transaction/${job.deliveredTx}` : undefined;
  const body =
    job.result ??
    [
      job.confirmation && `Confirmed: ${job.confirmation}`,
      job.reference && `Reference: ${job.reference}`,
    ]
      .filter(Boolean)
      .join(". ");
  const meta = pay("payment-completed", {
    ...(job.deliveredTx ? { deliveredTx: job.deliveredTx, deliveredHashscan: tx } : {}),
    ...(job.refundTx ? { refundTx: job.refundTx } : {}),
    jobStatus: job.status,
  });
  const words =
    state === "completed"
      ? "Delivered."
      : `Ended as ${job.status}${job.note ? `: ${job.note}` : ""}. The escrow refunds the buyer.`;
  const task = {
    ...setStatus(rec.task, state, [text(words)], meta),
    metadata: { ...keep, ...meta },
  };
  if (state !== "completed") return { ...rec, task };
  return {
    ...rec,
    task: {
      ...task,
      artifacts: [
        {
          artifactId: "result",
          name: "result",
          parts: [
            text(job.sealed ? "Delivered; the result is sealed to your key." : body || "Done."),
            data({
              escrowId: rec.escrowId,
              ...(job.sealed ? { sealed: job.sealed } : {}),
              ...(job.bookingId ? { bookingId: job.bookingId } : {}),
              ...(job.confirmation ? { confirmation: job.confirmation } : {}),
              ...(job.reference ? { reference: job.reference } : {}),
              ...(job.deliveredTx ? { deliveredTx: job.deliveredTx, hashscan: tx } : {}),
            }),
          ],
          metadata: { [X402.status]: "payment-completed" },
        },
      ],
    },
  };
}
