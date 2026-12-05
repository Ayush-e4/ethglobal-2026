import {
  canonical,
  DeliveryRecordSchema,
  ListingRecordSchema,
  recordDigest,
  recordSigner,
  SignedSchema,
} from "@app/records";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  hires,
  marketAgents,
  marketDeliveries,
  marketListings,
  marketReceipts,
  quotes,
} from "../db/schema";
import type { RecordPublisher } from "./publisher";

/** One payment the app made, for the public record: it points at the Hedera transaction. */
export interface Receipt {
  job: string; // the escrow (a hire), or a hash naming the lookup or shop payment
  task: string; // "hire-…", "lookup-…", "shop-…"
  mandateId: string;
  payer: string; // Hedera account
  payTo: string;
  amountUnits: string;
  hederaTx: string;
}

/** What the market answers an agent that sent a record. */
export type Answer =
  | { ok: true; status: "listed" | "unchanged" | "recorded" | "already" }
  | { ok: false; code: 400 | 403 | 404 | 409; error: string; message: string };

const refuse = (code: 400 | 403 | 404 | 409, error: string, message: string): Answer => ({
  ok: false,
  code,
  error,
  message,
});
const sameListing = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  canonical({ ...a, issuedAt: undefined }) === canonical({ ...b, issuedAt: undefined });
/** A lookup has no quote (its fee is in its listing): its delivery record carries this instead. */
export const LOOKUP_QUOTE = `0x${"00".repeat(32)}`;
const receiptKind = (task: string) =>
  task.startsWith("lookup-") ? "lookup" : task.startsWith("shop-") ? "shop" : "hire";

/**
 * The market's records, kept in Postgres (what the app reads) and put on the public topic.
 * Agents send their own listing and deliveries, signed with their key; we check the signature
 * is the agent's before keeping anything. Receipts are ours: every payment the app made.
 */
export function marketRecords(
  db: Db,
  pub: RecordPublisher,
  hooks: {
    onListed?: (agent: string) => void; // a new or changed listing: review it
    // An escrow as Hedera has it: how a lookup agent's delivery is checked (no hire row for it).
    escrowOf?: (id: `0x${string}`) => Promise<{ payee: string; state: string; resultHash: string }>;
  } = {},
) {
  /**
   * A lookup agent's delivery of an escrowed lookup (Scout paid it straight into escrow, so there
   * is no hire of ours): Hedera is the proof. The escrow is paid to this agent, it marked it
   * delivered (or the buyer released it) with exactly this answer hash.
   */
  async function lookupEscrowed(agent: string, job: string, resultHash?: string) {
    if (!hooks.escrowOf || !resultHash) return false;
    const [a] = await db
      .select({ kind: marketAgents.kind })
      .from(marketAgents)
      .where(eq(marketAgents.address, agent));
    if (a?.kind !== "lookup") return false;
    const e = await hooks.escrowOf(job as `0x${string}`).catch(() => null);
    return (
      !!e &&
      e.payee.toLowerCase() === agent &&
      (e.state === "delivered" || e.state === "released") &&
      e.resultHash.toLowerCase() === resultHash.toLowerCase()
    );
  }

  /** A signed record from its body: the record and who signed it as this kind (lowercase). */
  async function signed(body: unknown, kind: "listing" | "delivery") {
    const b = SignedSchema.safeParse(body);
    if (!b.success) return null;
    return { ...b.data, signer: await recordSigner(kind, b.data.record, b.data.signature) };
  }

  return {
    /** An agent lists itself, or updates its listing. The newest it signed counts. */
    async listing(body: unknown): Promise<Answer> {
      const s = await signed(body, "listing");
      if (!s) return refuse(400, "bad_request", "A record and its signature.");
      const parsed = ListingRecordSchema.safeParse(s.record);
      if (!parsed.success)
        return refuse(
          400,
          "bad_listing",
          parsed.error.issues.map((i) => i.path.join(".")).join(", "),
        );
      // Exactly the listing's fields: what was signed is kept and served as it came.
      if (Object.keys(s.record).some((k) => !(k in ListingRecordSchema.shape)))
        return refuse(400, "bad_listing", "Unknown fields in the listing.");
      const l = parsed.data;
      const agent = l.agent.toLowerCase();
      if (s.signer !== agent)
        return refuse(403, "bad_signature", "That listing isn't signed by the agent it names.");
      if (l.issuedAt * 1000 > Date.now() + 5 * 60_000)
        return refuse(400, "bad_listing", "issuedAt is in the future.");
      const [now] = await db
        .select({ payload: marketListings.payload, issuedAt: marketListings.issuedAt })
        .from(marketAgents)
        .innerJoin(marketListings, eq(marketListings.id, marketAgents.listingId))
        .where(eq(marketAgents.address, agent));
      if (now && sameListing(now.payload, s.record)) return { ok: true, status: "unchanged" };
      if (now && now.issuedAt.getTime() >= l.issuedAt * 1000)
        return refuse(409, "stale", "A newer listing from this agent is already in.");

      const digest = recordDigest("listing", s.record);
      const kind = l.kind ?? "booking";
      const listing = {
        agent,
        skill: l.skill,
        feeUnits: BigInt(l.feeUnits),
        kind,
        form: l.form ?? null,
        service: l.service ?? null,
      };
      const [row] = await db
        .insert(marketListings)
        .values({
          ...listing,
          payload: s.record,
          digest,
          signature: s.signature,
          issuedAt: new Date(l.issuedAt * 1000),
        })
        .onConflictDoNothing()
        .returning({ id: marketListings.id });
      if (!row) return { ok: true, status: "unchanged" }; // the very same signed listing again
      const current = {
        ...listing,
        name: l.name,
        title: l.title,
        description: l.description,
        endpoint: l.endpoint,
        hederaAccount: l.hederaAccount,
        guest: l.guest ?? null, // absent stays absent: see records-schema.ts
        listingId: row.id,
        updatedAt: new Date(),
      };
      await db
        .insert(marketAgents)
        .values({ address: agent, ...current })
        .onConflictDoUpdate({ target: marketAgents.address, set: current });
      void pub.publish(
        {
          type: "listing",
          agent,
          name: l.name,
          skill: l.skill,
          kind,
          feeUnits: l.feeUnits,
          endpoint: l.endpoint,
          issuedAt: l.issuedAt,
          digest, // of the full record (GET /market/agents/:address serves it), which `sig` signs
          sig: s.signature,
        },
        (at) =>
          db
            .update(marketListings)
            .set({ hcsSeq: at.seq, hcsTx: at.tx })
            .where(eq(marketListings.id, row.id)),
      );
      hooks.onListed?.(agent);
      return { ok: true, status: "listed" };
    },

    /**
     * An agent's own record that it delivered (or refunded) a paid job. Only for a hire we know,
     * paid to this agent: an agent can't pad its record with jobs nobody paid for.
     */
    async delivery(body: unknown): Promise<Answer> {
      const s = await signed(body, "delivery");
      if (!s) return refuse(400, "bad_request", "A record and its signature.");
      const parsed = DeliveryRecordSchema.safeParse(s.record);
      // Exactly the record's fields: it goes on the topic as signed, so nothing else rides along.
      const extra = Object.keys(s.record).some((k) => !(k in DeliveryRecordSchema.shape));
      if (!parsed.success || extra) return refuse(400, "bad_delivery", "Not a delivery record.");
      const d = parsed.data;
      const agent = d.agent.toLowerCase();
      if (s.signer !== agent)
        return refuse(403, "bad_signature", "That record isn't signed by the agent it names.");
      const [hire] = await db
        .select({ quoteKey: hires.quoteKey })
        .from(hires)
        .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
        .where(and(eq(hires.escrowId, d.job), eq(quotes.agentAddress, agent)));
      if (hire) {
        if (hire.quoteKey !== d.quote)
          return refuse(409, "wrong_quote", "That job was for another quote.");
      } else if (
        d.status !== "delivered" ||
        d.quote !== LOOKUP_QUOTE ||
        !(await lookupEscrowed(agent, d.job, d.resultHash))
      )
        return refuse(404, "no_such_job", "No hire of this agent with that escrow.");
      const [row] = await db
        .insert(marketDeliveries)
        .values({
          escrowId: d.job,
          status: d.status,
          agent,
          task: d.task,
          quoteKey: d.quote,
          resultHash: d.resultHash ?? null,
          signature: s.signature,
        })
        .onConflictDoNothing()
        .returning({ escrowId: marketDeliveries.escrowId });
      if (!row) return { ok: true, status: "already" };
      // As signed, with its signature: anyone can check it from the topic alone.
      void pub.publish({ type: "delivery", ...s.record, sig: s.signature }, (at) =>
        db
          .update(marketDeliveries)
          .set({ hcsSeq: at.seq, hcsTx: at.tx })
          .where(and(eq(marketDeliveries.escrowId, d.job), eq(marketDeliveries.status, d.status))),
      );
      return { ok: true, status: "recorded" };
    },

    /** Every payment the app made: kept, and on the public topic pointing at its transaction. */
    async receipt(r: Receipt) {
      const kind = receiptKind(r.task);
      const [row] = await db
        .insert(marketReceipts)
        .values({ ...r, kind, amountUnits: BigInt(r.amountUnits) })
        .onConflictDoNothing()
        .returning({ id: marketReceipts.id });
      if (!row) return;
      await pub.publish({ type: "receipt", kind, ...r }, (at) =>
        db
          .update(marketReceipts)
          .set({ hcsSeq: at.seq, hcsTx: at.tx })
          .where(eq(marketReceipts.id, row.id)),
      );
    },
  };
}

export type MarketRecords = ReturnType<typeof marketRecords>;
