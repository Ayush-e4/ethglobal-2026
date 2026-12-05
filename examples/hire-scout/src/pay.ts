import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type MandateClient, tokenIdToEvmAddress } from "@app/mandates";
import { openResult, type SealKeypair, sealedBook } from "@app/seal";
import { type HederaIds, MandateClientScheme, NETWORK } from "@app/x402";
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import type { Address, LocalAccount } from "viem";
import { DEFAULTS, LIMIT } from "./defaults";

interface Saved {
  mandateId: string;
  expiresAt: number;
  payee: string;
}

/**
 * Your own spending limit on the MandateRegistry (a "mandate"): owner and agent are both your
 * key, the only payee allowed is the agent you hire, and it is small and short-lived. So even a
 * hostile 402 can't take more than `LIMIT` or send it elsewhere. Made once, reused while it lasts.
 * Costs a little HBAR for gas (two transactions); the hire itself needs none (a relayer pays).
 */
export async function ensureMandate(d: {
  registry: MandateClient;
  account: LocalAccount;
  payee: Address;
  need: bigint;
  file: string;
  log: (line: string) => void;
}) {
  const saved: Saved | null = existsSync(d.file) ? JSON.parse(readFileSync(d.file, "utf8")) : null;
  if (
    saved &&
    saved.payee === d.payee &&
    saved.expiresAt > Date.now() / 1000 + 3600 &&
    (await d.registry.isActive(BigInt(saved.mandateId)).catch(() => false)) &&
    (await d.registry.remaining(BigInt(saved.mandateId))) >= d.need
  ) {
    d.log(`reusing your spending limit #${saved.mandateId}`);
    return BigInt(saved.mandateId);
  }
  const token = tokenIdToEvmAddress(DEFAULTS.usdcTokenId);
  const allowance = await d.registry.allowance(token, d.account.address);
  if (allowance < LIMIT.budgetUnits) {
    const r = await d.registry.approve(d.account, token, allowance + LIMIT.budgetUnits);
    d.log(
      `approved the registry to hold your USDC: ${DEFAULTS.hashscan}/transaction/${r.transactionHash}`,
    );
  }
  const expiresAt = Math.floor(Date.now() / 1000) + LIMIT.days * 86_400;
  const { id, receipt } = await d.registry.createMandate(d.account, {
    agent: d.account.address,
    token,
    budget: LIMIT.budgetUnits,
    perPaymentCap: LIMIT.perPaymentUnits,
    expiresAt: BigInt(expiresAt),
    payees: [d.payee],
  });
  d.log(
    `created spending limit #${id}: ${DEFAULTS.hashscan}/transaction/${receipt.transactionHash}`,
  );
  writeFileSync(d.file, JSON.stringify({ mandateId: id.toString(), expiresAt, payee: d.payee }));
  return id;
}

/**
 * POST /book: the first answer is 402 with x402 terms; the client signs a payment into escrow
 * (only to `payee`, only up to `feeUnits`, undo window of at least 30 s, review of 10 minutes or
 * more) and retries. Returns the escrow id, the job's URL and the Hedera transaction that paid.
 */
export async function payAndBook(d: {
  registry: MandateClient;
  ids: HederaIds;
  account: LocalAccount;
  ownerId: string; // your Hedera account id
  mandateId: bigint;
  bookUrl: string;
  quoteKey: string;
  feeUnits: bigint;
  payee: Address;
  /** Seal the booking to the agent; the job's result then comes back sealed to `replyKey`. */
  sealed?: { agent: string; agentKey: string; replyKey: SealKeypair };
  fetchImpl?: typeof fetch;
}) {
  let escrowId: string | undefined;
  const scheme = new MandateClientScheme({
    expect: { maxAmount: d.feeUnits, payee: d.payee, escrowOnly: true, minReviewSeconds: 600 },
    agent: d.account,
    mandateId: d.mandateId,
    owner: d.ownerId,
    registry: d.registry,
    ids: d.ids,
    minUndoSeconds: 30,
    onSigned: (p) => {
      escrowId = p.escrowId;
    },
  });
  const pay = wrapFetchWithPayment(
    d.fetchImpl ?? fetch,
    new x402Client().register(NETWORK, scheme),
  );
  const res = await pay(d.bookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-quote": d.quoteKey },
    // Scout needs nobody's details: a placeholder buyer is fine.
    body: JSON.stringify({
      quote: d.quoteKey,
      ...(d.sealed
        ? {
            sealed: sealedBook({
              agent: d.sealed.agent,
              agentKey: d.sealed.agentKey,
              quote: d.quoteKey,
              guest: PLACEHOLDER,
              replyKey: d.sealed.replyKey,
            }),
          }
        : { guest: PLACEHOLDER }),
    }),
    signal: AbortSignal.timeout(120_000),
  });
  const header = res.headers.get("PAYMENT-RESPONSE");
  const payment = header ? decodePaymentResponseHeader(header) : null;
  if (res.status !== 202 || !payment?.success || !escrowId)
    throw new Error(
      `not booked: HTTP ${res.status}${payment && !payment.success ? ` ${payment.errorReason}` : ""}`,
    );
  // We follow the escrow we signed, never the one the agent names.
  return {
    escrowId,
    payTx: payment.transaction,
    jobUrl: `${d.bookUrl.replace(/book$/, "")}jobs/${escrowId}`,
  };
}

const PLACEHOLDER = {
  firstName: "Outside",
  lastName: "Agent",
  email: "agent@example.com",
  phone: "+10000000000",
};

/** What a sealed job delivered, opened with the key it was sealed to (the escrow binds it). */
export const openJobResult = (k: SealKeypair, agent: string, escrowId: string, sealed: unknown) =>
  openResult<{ result?: string }>(k, agent, escrowId, sealed);

export interface Job {
  status: "held" | "booking" | "delivered" | "refunded" | "cancelled" | "failed";
  result?: string;
  sealed?: unknown; // the result, sealed to the key you booked with
  deliveredTx?: string;
  note?: string;
}

/** Polls the job until the brief is delivered (or it ends some other way). */
export async function waitForJob(
  jobUrl: string,
  opts: {
    everyMs?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    onStatus?: (s: string) => void;
  } = {},
): Promise<Job> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const end = Date.now() + (opts.timeoutMs ?? 15 * 60_000);
  let last = "";
  while (Date.now() < end) {
    const res = await fetchImpl(jobUrl, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (res?.ok) {
      const job = (await res.json()) as Job;
      if (job.status !== last) {
        last = job.status;
        opts.onStatus?.(last);
      }
      if (["delivered", "refunded", "cancelled", "failed"].includes(job.status)) return job;
    }
    await new Promise((r) => setTimeout(r, opts.everyMs ?? 10_000));
  }
  throw new Error(
    `still not done after ${(opts.timeoutMs ?? 900_000) / 60_000} minutes: ${jobUrl}`,
  );
}
