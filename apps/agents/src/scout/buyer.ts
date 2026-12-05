import { randomBytes } from "node:crypto";
import { sealedGet } from "@app/seal";
import type { SealedLookup } from "@app/x402";
import type { Hex } from "viem";
import type { Ledger } from "./ledger";
import { type Candidate, procure } from "./procure";
import type { Pick } from "./research";
import { rfqTerms } from "./rfq";
import type { Suppliers } from "./suppliers";

const short = (job: Hex) => job.slice(2, 14);
const rid = () => randomBytes(3).toString("hex");

/**
 * How Scout buys. For a skill it finds the candidates (suppliers.ts), asks the ones it would hire
 * for their price on this very request (rfq.ts), picks by value (procure.ts) and puts one signed
 * decision line on its books: who it asked, what each quoted, who it chose, what it saved. With a
 * single candidate there is nothing to compare, and it hires or skips that agent as before.
 */
export class Buyer {
  constructor(
    private readonly d: {
      suppliers: Suppliers;
      ledger: Ledger;
      /** Whether Scout pays into escrow: the escrow option's price is the one that counts. */
      escrow: boolean;
      /** Ask each agent for its live terms. Off: its listed price. */
      live?: boolean;
      fetchImpl?: typeof fetch;
    },
  ) {}

  async pick(skill: string, asked: Record<string, unknown>, job: Hex): Promise<Pick | null> {
    const found = await this.d.suppliers.candidates(skill).catch(() => [] as Candidate[]);
    if (found.length === 0) return null;
    if (found.length === 1 && found[0]) return this.single(found[0], job);
    const priced = await Promise.all(found.map((c) => this.priced(c, asked)));
    const p = procure(skill, priced);
    await this.d.ledger.add({
      id: `proc-${short(job)}-${rid()}`,
      kind: "decision",
      category: "agent",
      job,
      amountUnits: "0",
      description: p.summary.slice(0, 200),
      ...(p.chosen
        ? { counterparty: { account: p.chosen.hire.accountId, name: p.chosen.hire.name } }
        : {}),
      procurement: {
        skill,
        asked: p.asked.map((a) => ({
          name: a.c.hire.name,
          address: a.c.address,
          priceUnits: a.priceUnits.toString(),
          eligible: a.eligible,
          ...(a.note ? { note: a.note.slice(0, 120) } : {}),
        })),
        ...(p.chosen
          ? {
              chosen: {
                name: p.chosen.hire.name,
                address: p.chosen.address,
                priceUnits: p.chosen.hire.feeUnits.toString(),
              },
            }
          : {}),
        savedUnits: p.savedUnits.toString(),
      },
    });
    return p.chosen ? { hire: p.chosen.hire, verdict: p.chosen.verdict } : null;
  }

  /** One agent: hire it or skip it, with its record's reason on the books. */
  private async single(c: Candidate, job: Hex): Promise<Pick | null> {
    const v = c.verdict;
    await this.d.ledger.add({
      id: `dec-${short(job)}-${rid()}`,
      kind: "decision",
      category: "agent",
      job,
      amountUnits: "0",
      description: `${v.ok ? "Hired" : "Skipped"} ${c.hire.name}: ${v.reason}`.slice(0, 200),
      counterparty: { account: c.hire.accountId, name: c.hire.name },
    });
    return v.ok ? { hire: c.hire, verdict: v } : null;
  }

  /** The candidate at the price it quotes for this request (its listed price if it says none). */
  private async priced(c: Candidate, asked: Record<string, unknown>): Promise<Candidate> {
    if (!c.verdict.ok || this.d.live === false) return c;
    // Its input sealed to its key when it publishes one: a quote request never goes out in the clear
    // to an agent that could have been sent it sealed.
    const sealed: SealedLookup | undefined = c.verdict.seal
      ? sealedGet({
          purpose: "answer",
          agent: c.verdict.seal.address,
          agentKey: c.verdict.seal.key,
          input: asked,
        })
      : undefined;
    const live = await rfqTerms(
      { endpoint: c.hire.endpoint, input: asked, sealed, escrow: this.d.escrow },
      this.d.fetchImpl,
    );
    return live === null ? c : { ...c, live: true, hire: { ...c.hire, feeUnits: live } };
  }
}
