import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PaidJob } from "./types";

const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** A fresh read token (the capability to read one job's private data) and the hash we keep of it. */
export function newReadToken() {
  const token = randomBytes(32).toString("hex");
  return { token, hash: sha256(token).toString("hex") };
}

/** Whether `Authorization: Bearer <token>` is this job's read token (constant-time on the hash). */
export function readAllowed(job: Pick<PaidJob, "readTokenHash"> | undefined, header?: string) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(header ?? "");
  if (!job?.readTokenHash || !m?.[1]) return false;
  const want = Buffer.from(job.readTokenHash, "hex");
  const got = sha256(m[1]);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** All a stranger may learn of a private job: how it stands, and the delivery on Hedera. */
export const publicStatus = (job: PaidJob) => ({
  escrowId: job.escrowId,
  status: job.status,
  ...(job.deliveredTx ? { deliveredTx: job.deliveredTx } : {}),
});
