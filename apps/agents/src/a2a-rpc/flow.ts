import type { Form } from "@app/shared";
import { formatUsdc } from "@app/shared";
import type { Hono } from "hono";
import type { AgentSealing } from "../sealing";
import { call, errorCode, type Reply, receiptOf, signatureHeader, termsOf } from "./payment";
import { data, setStatus, text } from "./protocol";
import { sealedPart } from "./sealed";
import { type Part, type PaymentStatus, type TaskRecord, X402 } from "./types";

export interface Ctx {
  app: Hono; // the agent's own composed routes
  origin: string;
  form: Form;
  skill: string;
  publicUrl: string;
  network: string; // "testnet"
  sealing?: AgentSealing;
}

export const HASHSCAN = (c: Ctx) => `https://hashscan.io/${c.network}`;

/** The x402 extension metadata of a task's status. */
export const pay = (s: PaymentStatus, more: Record<string, unknown> = {}) => ({
  [X402.status]: s,
  ...more,
});

/** A guest for jobs that need nobody's details (a brief): the same placeholder the example uses. */
const PLACEHOLDER = {
  firstName: "A2A",
  lastName: "Agent",
  email: "agent@example.com",
  phone: "+10000000000",
};

type Update = (rec: TaskRecord, t: TaskRecord["task"]) => TaskRecord;
const withTask: Update = (rec, task) => ({ ...rec, task });

/** First step: the quote or the answer's price, then ask for payment (nothing is charged yet). */
export async function start(c: Ctx, rec: TaskRecord): Promise<TaskRecord> {
  return rec.kind === "lookup" ? startLookup(c, rec) : startBooking(c, rec);
}

function askPayment(rec: TaskRecord, terms: NonNullable<ReturnType<typeof termsOf>>, said: Part[]) {
  const a = terms.accepts[0];
  const amount = a ? ` ${formatUsdc(BigInt(a.amount))} USDC` : "";
  return {
    ...withTask(
      rec,
      setStatus(
        rec.task,
        "input-required",
        [
          text(`Payment required:${amount}. Sign one of the accepted options and send it back.`),
          ...said,
        ],
        pay("payment-required", { [X402.required]: terms }),
      ),
    ),
    awaitingPayment: true,
  };
}

const issues = (r: Reply) => (Array.isArray(r.json?.issues) ? (r.json.issues as string[]) : []);

async function startBooking(c: Ctx, rec: TaskRecord): Promise<TaskRecord> {
  const q = await call(c.app, c.origin, "GET", "/quote", {
    query: { ...rec.input, task: c.skill },
  });
  const offer = (q.json?.offers as Record<string, unknown>[] | undefined)?.[0];
  if (q.status === 400)
    return withTask(
      rec,
      setStatus(rec.task, "input-required", [text(`Can't quote that: ${issues(q).join("; ")}.`)]),
    );
  if (!offer || q.status !== 200)
    return withTask(
      rec,
      setStatus(rec.task, "rejected", [
        text(String(q.json?.reason ?? q.json?.error ?? "No offer for that request.")),
      ]),
    );
  const key = String(offer.key);
  const book = await call(c.app, c.origin, "POST", "/book", {
    headers: { "x-quote": key },
    body: {
      quote: key,
      guest: rec.guest ?? PLACEHOLDER,
      ...(rec.replyTo ? { replyTo: rec.replyTo } : {}),
    },
  });
  const terms = termsOf(book);
  if (book.status === 422)
    return withTask(
      rec,
      setStatus(rec.task, "input-required", [
        text(`${String(book.json?.message)} Send it as a data part: {"guest": {...}}.`),
      ]),
    );
  if (!terms)
    return withTask(
      rec,
      setStatus(rec.task, "failed", [
        text(`Could not ask for payment: ${book.status} ${String(book.json?.error ?? "")}`),
      ]),
    );
  // A sealed request gets its offer sealed too: the summary names what was asked.
  const hidden = sealedPart(c.sealing, rec.replyTo, rec.task.id, { offer });
  return askPayment(
    { ...rec, quoteKey: key },
    terms,
    hidden
      ? [text("Quote ready (sealed to your key)."), hidden]
      : [text(String(offer.summary ?? offer.title ?? "Quote ready.")), data({ offer })],
  );
}

async function startLookup(c: Ctx, rec: TaskRecord): Promise<TaskRecord> {
  const r = await call(c.app, c.origin, "GET", "/answer", { query: rec.input });
  const terms = termsOf(r);
  if (r.status === 400)
    return withTask(
      rec,
      setStatus(rec.task, "input-required", [text(`Can't look that up: ${issues(r).join("; ")}.`)]),
    );
  if (r.status === 404)
    return withTask(
      rec,
      setStatus(rec.task, "rejected", [text("Nothing found for that: nothing was charged.")]),
    );
  if (!terms)
    return withTask(
      rec,
      setStatus(rec.task, "failed", [text(`Could not ask for payment: ${r.status}`)]),
    );
  return askPayment(rec, terms, []);
}

/** The payment-failed state of a task: spec section 4.5 (failed, with the error and a receipt). */
function paymentFailed(c: Ctx, rec: TaskRecord, r: Reply): TaskRecord {
  const given = receiptOf(r);
  const reason = String(given?.errorReason ?? termsOf(r)?.error ?? r.json?.error ?? r.status);
  const receipt = given ?? { success: false, network: `hedera:${c.network}`, errorReason: reason };
  return withTask(
    { ...rec, awaitingPayment: false },
    setStatus(
      rec.task,
      "failed",
      [text(`Payment failed: ${reason}. Nothing was charged.`)],
      pay("payment-failed", {
        [X402.error]: errorCode(reason, r),
        [X402.receipts]: [...((rec.task.metadata?.[X402.receipts] as unknown[]) ?? []), receipt],
      }),
    ),
  );
}

/** The client's signed payment arrived: the same routes verify and settle it, then the work starts. */
export async function submit(c: Ctx, rec: TaskRecord, payload: unknown): Promise<TaskRecord> {
  const sig = signatureHeader(payload);
  if (rec.kind === "lookup") {
    const r = await call(c.app, c.origin, "GET", "/answer", {
      query: rec.input,
      headers: { "PAYMENT-SIGNATURE": sig },
    });
    const receipt = receiptOf(r);
    if (r.status !== 200 || !receipt?.success) return paymentFailed(c, rec, r);
    const done = setStatus(
      rec.task,
      "completed",
      [text("Paid. Here is the answer.")],
      pay("payment-completed", {
        [X402.required]: undefined,
        [X402.receipts]: [receipt],
      }),
    );
    const escrow = r.json?.escrow as { id?: string } | undefined;
    return {
      ...withTask(
        { ...rec, awaitingPayment: false, ...(escrow?.id ? { escrowId: escrow.id } : {}) },
        done,
      ),
      task: {
        ...done,
        artifacts: [
          {
            artifactId: "answer",
            name: "answer",
            parts: [
              sealedPart(c.sealing, rec.replyTo, rec.task.id, {
                answer: r.json?.answer,
                ...(escrow ? { escrow } : {}),
              }) ?? data({ answer: r.json?.answer, ...(escrow ? { escrow } : {}) }),
            ],
            metadata: {
              payTx: receipt.transaction,
              hashscan: `${HASHSCAN(c)}/transaction/${receipt.transaction}`,
            },
          },
        ],
      },
    };
  }
  const r = await call(c.app, c.origin, "POST", "/book", {
    headers: { "x-quote": rec.quoteKey ?? "", "PAYMENT-SIGNATURE": sig },
    body: {
      quote: rec.quoteKey,
      guest: rec.guest ?? PLACEHOLDER,
      ...(rec.replyTo ? { replyTo: rec.replyTo } : {}),
    },
  });
  const receipt = receiptOf(r);
  const escrowId = String(r.json?.escrowId ?? "");
  if (r.status !== 202 || !receipt?.success || !escrowId) return paymentFailed(c, rec, r);
  const jobUrl = String(r.json?.jobUrl ?? `${c.publicUrl}/jobs/${escrowId}`);
  const meta = pay("payment-completed", {
    [X402.required]: undefined,
    [X402.receipts]: [receipt],
    escrowId,
    jobUrl,
    // A private job (Browse): the buyer's own key to read its steps and answer.
    ...(typeof r.json?.readToken === "string" ? { readToken: r.json.readToken } : {}),
    payTx: receipt.transaction,
    hashscan: `${HASHSCAN(c)}/transaction/${receipt.transaction}`,
  });
  return withTask(
    { ...rec, awaitingPayment: false, escrowId },
    setStatus(
      rec.task,
      "working",
      [text(`Paid into escrow (${escrowId}). The work starts after the undo window.`)],
      meta,
    ),
  );
}
