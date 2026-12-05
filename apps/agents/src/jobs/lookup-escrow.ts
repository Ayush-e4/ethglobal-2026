import type { MandateClient } from "@app/mandates";
import type { MarketClient } from "@app/records";
import { answerHash } from "@app/x402";
import type { Hex, LocalAccount } from "viem";
import type { JsonStore } from "../store";
import { termsProblem } from "./terms";

/**
 * The terms a lookup agent offers when it is paid into escrow: no undo window (the answer is
 * already in the buyer's hands), a short time to mark it delivered, and a short review. Short
 * on purpose: a lookup is worth a fraction of a cent.
 */
export const LOOKUP_ESCROW_TERMS = {
  undoSeconds: 0,
  deliverWithinSeconds: 600,
  reviewSeconds: 300,
};

export interface EscrowedLookup {
  escrowId: Hex;
  status: "held" | "delivered" | "released" | "refunded" | "failed";
  answerHash: Hex; // what it marks delivered with: keccak256 of the answer's JSON text
  deliveredTx?: string;
  refundTx?: string;
  note?: string;
}

/** A lookup has no quote (its fee is in its listing): the zero hash stands in for it. */
export const LOOKUP_QUOTE: Hex = `0x${"00".repeat(32)}`;

const RETRY_MS = 3_000; // then 6 s, 9 s…
const MAX_RETRIES = 8;

/**
 * A lookup agent's escrowed answers. The answer went back in the paid response; here the agent
 * keeps its side of the deal: it marks the escrow delivered with the answer's hash (the buyer
 * checks it against what it got), and it refunds if the buyer reports the answer. The fee is
 * paid by the registry when the buyer releases it or the review window ends. State lives in a
 * file, so a restart picks up what was not delivered yet.
 */
export class EscrowedLookups {
  constructor(
    private readonly d: {
      registry: MandateClient;
      agent: LocalAccount; // the escrow's payee: only it can mark delivered or refund
      jobs: JsonStore<EscrowedLookup>;
      feeUnits: bigint;
      // Where its signed delivery records go, and the task they name (its skill). Without one,
      // nothing is filed: the answer and the Hedera delivery do not depend on it.
      market?: Pick<MarketClient, "delivery">;
      task?: string;
      retryMs?: number;
    },
  ) {}

  /** The payment settled into escrow for us: check it is what was offered, then deliver. */
  async accept(escrowId: Hex, answer: unknown, salt?: string) {
    const escrow = await this.d.registry.getEscrow(escrowId);
    if (
      escrow.state !== "held" ||
      escrow.payee.toLowerCase() !== this.d.agent.address.toLowerCase()
    )
      return { ok: false as const, reason: "not held for this agent" };
    // No undo window (or the buyer could take the answer, then cancel), and the offered review.
    const problem =
      escrow.amount < this.d.feeUnits
        ? "less than the fee is held"
        : termsProblem(escrow, LOOKUP_ESCROW_TERMS, { lookup: true });
    if (problem) {
      // Held for terms we did not offer: refund it, and the answer is not given.
      const r = await this.d.registry.refund(this.d.agent, escrowId).catch(() => null);
      return { ok: false as const, reason: problem, refundTx: r?.transactionHash };
    }
    const job: EscrowedLookup = { escrowId, status: "held", answerHash: answerHash(answer, salt) };
    this.d.jobs.set(escrowId, job);
    this.schedule(escrowId, 0);
    return { ok: true as const, job };
  }

  get = (escrowId: string) => this.d.jobs.get(escrowId);

  /** After a restart: carry on with anything still held. */
  resume() {
    for (const [id, job] of this.d.jobs.all())
      if (job.status === "held") this.schedule(id as Hex, 0);
  }

  private schedule(escrowId: Hex, attempt: number) {
    const wait = attempt === 0 ? 0 : (this.d.retryMs ?? RETRY_MS) * attempt;
    setTimeout(
      () =>
        void this.deliver(escrowId).catch((e) => {
          const again = attempt < MAX_RETRIES;
          console.error(`lookup ${escrowId}: ${e}${again ? " (will retry)" : ""}`);
          if (again) this.schedule(escrowId, attempt + 1);
          else this.save(escrowId, { status: "failed", note: String(e).slice(0, 120) });
        }),
      wait,
    ).unref();
  }

  /** Marks it delivered with the answer's hash; skipped if the buyer already settled it. */
  async deliver(escrowId: Hex) {
    const job = this.d.jobs.get(escrowId);
    if (job?.status !== "held") return;
    const escrow = await this.d.registry.getEscrow(escrowId);
    if (escrow.state === "released") return void this.save(escrowId, { status: "released" });
    if (escrow.state === "refunded") return void this.save(escrowId, { status: "refunded" });
    if (escrow.state !== "held") return void this.save(escrowId, { status: "delivered" });
    const r = await this.d.registry.markDelivered(this.d.agent, escrowId, job.answerHash);
    this.save(escrowId, { status: "delivered", deliveredTx: r.transactionHash });
    this.tellMarket(escrowId, job.answerHash);
  }

  /**
   * Its own signed record of the delivery, as a booking agent files one, so a lookup agent's
   * record is made of verifiable deliveries too (the market checks the escrow on Hedera: paid to
   * us, marked delivered with this hash). Best effort: never holds the answer up.
   */
  private tellMarket(escrowId: Hex, resultHash: Hex) {
    const { market, task } = this.d;
    if (!market || !task) return;
    void market
      .delivery({ job: escrowId, task, quote: LOOKUP_QUOTE, status: "delivered", resultHash })
      .catch((e) => console.error(`market delivery record for ${escrowId}: ${e}`));
  }

  /**
   * The buyer disputed it on Hedera (only the buyer can, so Hedera is the proof): our policy for
   * a lookup is that a report is enough, and the fee goes back.
   */
  async onDispute(escrowId: Hex) {
    const job = this.d.jobs.get(escrowId);
    if (!job) return { outcome: "not_found" as const };
    if (job.status === "refunded") return { outcome: "refunded" as const, refundTx: job.refundTx };
    const escrow = await this.d.registry.getEscrow(escrowId);
    if (escrow.state !== "disputed") return { outcome: "not_disputed" as const };
    const r = await this.d.registry.refund(this.d.agent, escrowId);
    this.save(escrowId, { status: "refunded", refundTx: r.transactionHash, note: "disputed" });
    return { outcome: "refunded" as const, refundTx: r.transactionHash };
  }

  private save(escrowId: Hex, changes: Partial<EscrowedLookup>) {
    const job = this.d.jobs.get(escrowId);
    if (job) this.d.jobs.set(escrowId, { ...job, ...changes });
  }
}
