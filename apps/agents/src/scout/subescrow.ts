import type { MandateClient } from "@app/mandates";
import type { Answer } from "@app/shared";
import type { Address, Hex, LocalAccount } from "viem";
import type { JsonStore } from "../store";
import { answerProblem } from "./check";
import type { Hire } from "./config";
import type { Ledger } from "./ledger";

/** A lookup Scout paid into escrow and now has to settle: release it, dispute it, or reclaim it. */
export interface PendingSub {
  escrowId: Hex;
  job: Hex;
  hire: Pick<Hire, "name" | "accountId" | "endpoint">;
  payee: Address;
  amountUnits: string;
  answerHash: Hex; // keccak256 of the answer as it came, to compare with what the agent delivered
  problem: string | null; // why the answer is no good, from Scout's own check; null: it checks out
  deliverBy: number; // unix seconds
  step: "delivery" | "refund"; // waiting for the agent to deliver, or to refund a dispute
}

export type SubOutcome = "released" | "refunded" | "disputed" | "pending";

type Registry = Pick<MandateClient, "getEscrow" | "release" | "dispute" | "reclaim">;
const e12 = (id: Hex) => id.slice(2, 14);

/**
 * Settles the lookups Scout paid into escrow, from its own mandate. Scout is both owner and agent
 * of that mandate, so it is the buyer: once the agent has marked an answer delivered (on Hedera,
 * with the answer's hash), Scout checks it, and
 *   - useful, and the hash is the answer it received: `release` at once, so the agent is paid now;
 *   - not useful, or a different answer than the hash: `dispute`, and the agent refunds;
 *   - never delivered: nothing is released; after `deliverBy` Scout `reclaim`s it.
 * Every step is a line on Scout's books, and a refund reverses the cost with a credit line. What
 * can't be settled yet is kept in a file and picked up by `sweep`, so a restart loses nothing.
 */
export class SubEscrows {
  constructor(
    private readonly d: {
      registry: Registry;
      agent: LocalAccount; // Scout: the mandate's owner and agent, so the buyer
      ledger: Ledger;
      pending: JsonStore<PendingSub>;
      waitMs?: number; // how long to wait for the agent to deliver before leaving it to `sweep`
      pollMs?: number;
      sleep?: (ms: number) => Promise<void>;
      now?: () => number; // unix seconds
      fetchImpl?: typeof fetch;
      log?: (line: string) => void;
    },
  ) {}

  /** Right after paying: wait for delivery, then decide. */
  async settle(s: {
    escrowId: Hex;
    job: Hex;
    hire: PendingSub["hire"];
    payee: Address;
    amountUnits: bigint;
    answer: Answer;
    answerHash: Hex;
    asked: Record<string, unknown>;
  }): Promise<SubOutcome> {
    const now = this.d.now?.() ?? Math.floor(Date.now() / 1000);
    const p: PendingSub = {
      escrowId: s.escrowId,
      job: s.job,
      hire: s.hire,
      payee: s.payee,
      amountUnits: s.amountUnits.toString(),
      answerHash: s.answerHash,
      problem: answerProblem(s.asked, s.answer),
      deliverBy: Number((await this.d.registry.getEscrow(s.escrowId)).deliverBy) || now + 600,
      step: "delivery",
    };
    this.d.pending.set(p.escrowId, p); // before anything can fail: a restart still settles it
    const wait = this.d.waitMs ?? 60_000;
    const poll = this.d.pollMs ?? 3_000;
    for (let waited = 0; ; waited += poll) {
      const outcome = await this.step(p);
      if (outcome !== "pending" || waited >= wait) return outcome;
      await (this.d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(poll);
    }
  }

  /**
   * Scout signed an escrowed payment but no answer came back (the agent was down, or the reply
   * was lost). If Hedera did hold the money, book it and keep it to reclaim after `deliverBy`;
   * the agent never recorded it, so it will never deliver.
   */
  async adopt(escrowId: Hex, job: Hex, hire: PendingSub["hire"], payee: Address, units: bigint) {
    const e = await this.d.registry.getEscrow(escrowId).catch(() => null);
    if (e?.state !== "held") return;
    await this.d.ledger.add({
      id: `agent-${e12(job)}-${e12(escrowId).slice(0, 6)}`,
      kind: "cost",
      category: "agent",
      job,
      escrow: escrowId,
      amountUnits: units.toString(),
      description: `Paid into escrow: ${hire.name}, but no answer came back; reclaiming it after the deadline`,
      counterparty: { account: hire.accountId, address: payee, name: hire.name },
    });
    this.d.pending.set(escrowId, {
      escrowId,
      job,
      hire,
      payee,
      amountUnits: units.toString(),
      answerHash: `0x${"00".repeat(32)}`,
      problem: "no answer came back",
      deliverBy: Number(e.deliverBy),
      step: "delivery",
    });
  }

  /** Settles what is still open: deliveries that came late, refunds, and what was never delivered. */
  async sweep(): Promise<void> {
    for (const [, p] of this.d.pending.all())
      await this.step(p).catch((e) =>
        (this.d.log ?? console.error)(`sub-hire ${p.escrowId}: ${String(e).slice(0, 120)}`),
      );
  }

  private readonly inflight = new Map<string, Promise<SubOutcome>>();

  /**
   * One look at the escrow, and whatever it calls for, one at a time per escrow: `settle` and
   * `sweep` may both come for the same one, and the loser's release or dispute would revert and
   * drop an answer that was in fact released. The second caller waits for the first's outcome.
   */
  private step(p: PendingSub): Promise<SubOutcome> {
    const key = p.escrowId.toLowerCase();
    const running = this.inflight.get(key);
    if (running) return running;
    // Already settled and removed by a step that finished meanwhile: nothing left to do.
    if (!this.d.pending.get(p.escrowId)) return Promise.resolve("pending");
    const run = this.stepOnce(p).finally(() => this.inflight.delete(key));
    this.inflight.set(key, run);
    return run;
  }

  /** Removes it from `pending` once final. */
  private async stepOnce(p: PendingSub): Promise<SubOutcome> {
    const e = await this.d.registry.getEscrow(p.escrowId);
    const now = this.d.now?.() ?? Math.floor(Date.now() / 1000);
    switch (e.state) {
      case "delivered": {
        await this.decide(
          p,
          "delivered",
          `${p.hire.name} marked its answer delivered on Hedera`,
          await this.deliveredTx(p),
        );
        const bad =
          p.problem ??
          (e.resultHash.toLowerCase() === p.answerHash.toLowerCase()
            ? null
            : "the agent delivered a different answer than the one it sent");
        // The books say it did not match, never what was asked.
        return bad
          ? this.dispute(p, p.problem ? "it did not match the request" : bad)
          : this.release(p);
      }
      case "released":
        await this.decide(p, "paid", `${p.hire.name} was paid: Hedera released the fee`);
        return this.done(p, "released");
      case "refunded":
        await this.credit(p, "refunded by the agent");
        return this.done(p, "refunded");
      case "disputed":
        return this.askRefund(p);
      case "held":
        if (now > Number(e.deliverBy)) return this.reclaim(p);
        return "pending";
      default:
        return "pending";
    }
  }

  /** The agent's delivery transaction, from the agent (best effort: Hedera has it too). */
  private async deliveredTx(p: PendingSub): Promise<string | undefined> {
    const res = await (this.d.fetchImpl ?? fetch)(
      new URL(`escrows/${p.escrowId}`, `${p.hire.endpoint.replace(/\/$/, "")}/`),
      { signal: AbortSignal.timeout(5_000) },
    ).catch(() => null);
    const j = (await res?.json().catch(() => null)) as { deliveredTx?: string } | null;
    return j?.deliveredTx;
  }

  private async release(p: PendingSub): Promise<SubOutcome> {
    const r = await this.d.registry.release(this.d.agent, p.escrowId);
    await this.decide(
      p,
      "released",
      `Released ${p.hire.name}'s fee: the answer checks out`,
      r.transactionHash,
    );
    return this.done(p, "released");
  }

  private async dispute(p: PendingSub, why: string): Promise<SubOutcome> {
    const r = await this.d.registry.dispute(this.d.agent, p.escrowId);
    await this.decide(p, "disputed", `Disputed ${p.hire.name}'s answer: ${why}`, r.transactionHash);
    return this.askRefund(p);
  }

  /** A disputed escrow stays frozen until the agent refunds it: ask, and book it if it did. */
  private async askRefund(p: PendingSub): Promise<SubOutcome> {
    this.d.pending.set(p.escrowId, { ...p, step: "refund" });
    const res = await (this.d.fetchImpl ?? fetch)(
      new URL(`escrows/${p.escrowId}/dispute`, `${p.hire.endpoint.replace(/\/$/, "")}/`),
      { method: "POST", signal: AbortSignal.timeout(30_000) },
    ).catch(() => null);
    const body = (await res?.json().catch(() => null)) as {
      outcome?: string;
      refundTx?: string;
    } | null;
    const state = (await this.d.registry.getEscrow(p.escrowId)).state;
    if (state !== "refunded") return "disputed"; // stays pending: `sweep` asks again
    await this.credit(p, "it refunded after the dispute", body?.refundTx);
    return this.done(p, "refunded");
  }

  private async reclaim(p: PendingSub): Promise<SubOutcome> {
    const r = await this.d.registry.reclaim(this.d.agent, p.escrowId);
    await this.decide(
      p,
      "reclaimed",
      `Took back the fee: ${p.hire.name} never delivered`,
      r.transactionHash,
    );
    await this.credit(p, "never delivered, so Scout reclaimed it", r.transactionHash);
    return this.done(p, "refunded");
  }

  /** The cost of a refunded sub-hire is reversed, so the margin stays honest. */
  private credit(p: PendingSub, why: string, tx?: string) {
    return this.d.ledger.add({
      id: `credit-${e12(p.escrowId)}`,
      kind: "credit",
      category: "agent",
      job: p.job,
      escrow: p.escrowId,
      amountUnits: p.amountUnits,
      description: `${p.hire.name}'s fee came back: ${why}`.slice(0, 200),
      counterparty: { account: p.hire.accountId, address: p.payee, name: p.hire.name },
      ...(tx ? { tx } : {}),
    });
  }

  /** A decision line: not money, one per step, once (its id names the step). */
  private decide(p: PendingSub, step: string, description: string, tx?: string) {
    return this.d.ledger.add({
      id: `dec-${e12(p.escrowId)}-${step}`,
      kind: "decision",
      category: "agent",
      job: p.job,
      escrow: p.escrowId,
      amountUnits: "0",
      description: description.slice(0, 200),
      counterparty: { account: p.hire.accountId, address: p.payee, name: p.hire.name },
      ...(tx ? { tx } : {}),
    });
  }

  private done(p: PendingSub, outcome: SubOutcome): SubOutcome {
    this.d.pending.delete(p.escrowId);
    return outcome;
  }
}
