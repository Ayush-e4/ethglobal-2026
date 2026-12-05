import type { MandateClient } from "@app/mandates";
import type { HederaIds } from "@app/x402";
import { payForAnswer, type SealedLookup } from "@app/x402";
import type { Address, Hex, LocalAccount } from "viem";
import type { JsonStore } from "../store";
import type { Hire } from "./config";

interface SavedMandate {
  mandateId: string;
  expiresAt: number; // unix seconds
  payees: string[];
}

/** The shortest review window Scout accepts on a lookup: time enough to dispute a bad answer. */
const MIN_REVIEW_SECONDS = 120;

/** Scout's own spending limit: small, short, and only to the agents it may hire. */
export const MANDATE_TERMS = {
  budgetUnits: BigInt(250_000), // 0.25 USDC
  perPaymentUnits: BigInt(10_000), // 0.01 USDC: far above a lookup fee, far below a surprise
  days: 14,
};

/**
 * Pays for Scout's inputs from its own account. Scout is both the owner and the agent of its own
 * mandate (owner = its Hedera account, agent = its key); the mandate names the agents it may hire,
 * so a bad 402 can't move its money elsewhere. It signs each x402 payment (MandateClientScheme,
 * inside payForAnswer) and our relayer pays the gas. The mandate is made once, when first needed,
 * and again when it's spent, expired or the list of agents changes.
 */
export class ScoutPayer {
  private making: Promise<bigint> | null = null;
  /** Agents found on the market: added to the mandate's payees the first time one is paid. */
  private readonly found = new Map<string, Hire>();

  constructor(
    private readonly d: {
      registry: MandateClient;
      ids: HederaIds;
      agent: LocalAccount; // Scout's key: owner of the mandate, and the agent that signs
      ownerAccount: string; // Scout's Hedera account id
      token: Address; // USDC
      hires: Hire[];
      saved: JsonStore<SavedMandate>;
      fetchImpl?: typeof fetch;
    },
  ) {}

  /** The address a hire is paid at: its account's EVM address. */
  payee(h: Hire): Promise<Address> {
    return this.d.ids.evmAddress(h.accountId);
  }

  /** Makes room for an agent in the mandate (a new list of payees makes a new mandate). */
  allow(h: Hire) {
    this.found.set(h.accountId, h);
  }

  async mandate(need: bigint): Promise<bigint> {
    this.making ??= this.ensure(need).finally(() => {
      this.making = null;
    });
    return this.making;
  }

  private async ensure(need: bigint): Promise<bigint> {
    const { registry, agent, token, saved } = this.d;
    const known = [...this.d.hires, ...this.found.values()];
    const payees = [...new Set(await Promise.all(known.map((h) => this.payee(h))))].sort();
    const have = saved.get("current");
    if (
      have &&
      have.expiresAt > Date.now() / 1000 + 3600 &&
      have.payees.join() === payees.join() &&
      (await registry.isActive(BigInt(have.mandateId)).catch(() => false)) &&
      (await registry.remaining(BigInt(have.mandateId))) >= need
    )
      return BigInt(have.mandateId);

    const t = MANDATE_TERMS;
    const allowance = await registry.allowance(token, agent.address);
    if (allowance < t.budgetUnits) await registry.approve(agent, token, allowance + t.budgetUnits);
    const expiresAt = Math.floor(Date.now() / 1000) + t.days * 86_400;
    const { id } = await registry.createMandate(agent, {
      agent: agent.address,
      token,
      budget: t.budgetUnits,
      perPaymentCap: t.perPaymentUnits,
      expiresAt: BigInt(expiresAt),
      payees,
    });
    saved.set("current", { mandateId: id.toString(), expiresAt, payees });
    return id;
  }

  /** One paid lookup. The answer is found before payment is asked for, so nothing found is free. */
  async pay(h: Hire, input: Record<string, unknown>, sealed?: SealedLookup) {
    this.allow(h);
    const mandateId = await this.mandate(h.feeUnits);
    const payee = await this.payee(h);
    const r = await payForAnswer({
      registry: this.d.registry,
      ids: this.d.ids,
      concierge: this.d.agent,
      mandateId,
      ownerAccount: this.d.ownerAccount,
      endpoint: h.endpoint,
      input,
      expect: { maxAmount: h.feeUnits, payee },
      sealed,
      fetchImpl: this.d.fetchImpl,
    });
    return { ...r, payee };
  }

  /**
   * One lookup paid into escrow instead: the same mandate and key, but the fee is held in the
   * registry and Scout decides afterwards (subescrow.ts). The escrow id comes from what Scout
   * signed itself, never from the agent's reply. Refuses an agent whose review window is shorter
   * than `minReviewSeconds`, or that doesn't offer escrow at all.
   */
  async payEscrowed(h: Hire, input: Record<string, unknown>, sealed?: SealedLookup) {
    this.allow(h);
    const mandateId = await this.mandate(h.feeUnits);
    const payee = await this.payee(h);
    let escrowId: Hex | undefined;
    try {
      const r = await payForAnswer({
        registry: this.d.registry,
        ids: this.d.ids,
        concierge: this.d.agent,
        mandateId,
        ownerAccount: this.d.ownerAccount,
        endpoint: h.endpoint,
        input,
        expect: { maxAmount: h.feeUnits, payee },
        escrow: { minReviewSeconds: MIN_REVIEW_SECONDS, onSigned: (p) => (escrowId = p.escrowId) },
        sealed,
        fetchImpl: this.d.fetchImpl,
      });
      if (!escrowId) throw new Error("the payment was not held in escrow");
      return { ...r, payee, escrowId };
    } catch (e) {
      // Signed but no answer came back: the money may be held. The caller checks (subescrow.ts).
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { escrowId, payee });
    }
  }
}
