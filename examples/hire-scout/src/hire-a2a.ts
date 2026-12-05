import type { MandateClient } from "@app/mandates";
import { formatUsdc } from "@app/shared";
import { type HederaIds, MandateClientScheme, NETWORK } from "@app/x402";
import { x402Client } from "@x402/fetch";
import type { LocalAccount } from "viem";
import {
  KEY,
  type PaymentTerms,
  rpc,
  type Task,
  termsOf,
  userMessage,
  waitForTask,
  wordsOf,
} from "./a2a";
import { DEFAULTS } from "./defaults";
import { ensureMandate } from "./pay";

/** The agent's A2A JSON-RPC endpoint: the card's `url`, or `<base>/a2a` for an older card. */
export const a2aUrl = (cardUrl: string, base: string) =>
  /\/a2a$/.test(cardUrl) ? cardUrl : `${base.replace(/\/+$/, "")}/a2a`;

/** Signs the payment the task asks for, with your spending limit: only to the agent, only into escrow. */
export async function signTerms(
  d: {
    registry: MandateClient;
    ids: HederaIds;
    account: LocalAccount;
    ownerId: string;
    mandateId: bigint;
    payee: `0x${string}`;
    maxUnits: bigint;
  },
  terms: PaymentTerms,
) {
  const scheme = new MandateClientScheme({
    expect: { maxAmount: d.maxUnits, payee: d.payee, escrowOnly: true, minReviewSeconds: 600 },
    agent: d.account,
    mandateId: d.mandateId,
    owner: d.ownerId,
    registry: d.registry,
    ids: d.ids,
    minUndoSeconds: 30,
  });
  return new x402Client().register(NETWORK, scheme).createPaymentPayload(terms as never);
}

/**
 * Hires an agent purely over A2A: message/send (the form as a data part) → input-required with
 * x402.payment.status "payment-required" → message/send again with "payment-submitted" and the
 * signed payment → working → tasks/get until completed. `dryRun` stops before anything is paid.
 */
export async function hireOverA2A(d: {
  url: string;
  input: Record<string, unknown>;
  maxUnits: bigint;
  dryRun: boolean;
  fetchImpl?: typeof fetch;
  log: (line: string) => void;
  pay?: Omit<Parameters<typeof signTerms>[0], "maxUnits" | "mandateId"> & { mandateFile: string };
}): Promise<Task | null> {
  const hashscan = DEFAULTS.hashscan;
  const first = await rpc(
    d.url,
    "message/send",
    userMessage([{ kind: "data", data: d.input }]),
    d.fetchImpl,
  );
  const terms = termsOf(first);
  if (!terms)
    throw new Error(
      `not asked for payment (${first.status.state}): ${wordsOf(first.status.message?.parts)}`,
    );
  const ask = terms.accepts.find((a) => a.extra?.escrow) ?? terms.accepts[0];
  if (!ask) throw new Error("the agent offered no payment option");
  d.log(`2. A2A task ${first.id}: ${wordsOf(first.status.message?.parts)}`);
  if (BigInt(ask.amount) > d.maxUnits)
    throw new Error(
      `price ${formatUsdc(BigInt(ask.amount))} USDC is above your limit of ${formatUsdc(d.maxUnits)}`,
    );
  if (d.dryRun || !d.pay) {
    d.log(`
DRY RUN: nothing was paid. With HEDERA_PRIVATE_KEY set it would now:
  3. create (once) your spending limit on the registry ${hashscan}/contract/${DEFAULTS.registryId}
  4. sign ${formatUsdc(BigInt(ask.amount))} USDC into escrow and send it in a second message/send
     (taskId ${first.id}, metadata ${KEY.status}: "payment-submitted")
  5. poll tasks/get until the task is completed`);
    return null;
  }
  const p = d.pay;
  const mandateId = await ensureMandate({
    registry: p.registry,
    account: p.account,
    payee: p.payee,
    need: BigInt(ask.amount),
    file: p.mandateFile,
    log: (l) => d.log(`3. ${l}`),
  });
  const payload = await signTerms({ ...p, mandateId, maxUnits: BigInt(ask.amount) }, terms);
  const paid = await rpc(
    d.url,
    "message/send",
    userMessage([{ kind: "text", text: "Payment attached." }], {
      taskId: first.id,
      metadata: { [KEY.status]: "payment-submitted", [KEY.payload]: payload },
    }),
    d.fetchImpl,
  );
  const m = paid.status.message?.metadata ?? {};
  d.log(`4. ${paid.status.state}: ${wordsOf(paid.status.message?.parts)}`);
  if (m.hashscan) d.log(`   paid: ${String(m.hashscan)}   escrow ${String(m.escrowId)}`);
  if (paid.status.state === "failed") throw new Error("the payment did not go through");
  const done = await waitForTask(d.url, first.id, {
    fetchImpl: d.fetchImpl,
    onState: (s) => d.log(`5. task: ${s}`),
  });
  const result = done.artifacts?.[0]?.parts.find((x) => x.kind === "text")?.text;
  const tx = done.status.message?.metadata?.deliveredHashscan;
  if (tx) d.log(`   delivered on Hedera: ${String(tx)}`);
  d.log(
    done.status.state === "completed"
      ? `\n${result}\n`
      : `ended as ${done.status.state} (the escrow refunds you)`,
  );
  return done;
}
