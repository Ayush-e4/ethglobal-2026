import { FormSchema, ServiceSchema } from "@app/shared";
import { z } from "zod";

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const bytes32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const units = z.string().regex(/^\d+$/); // USDC base units (6 decimals), as a string
const hederaId = z.string().regex(/^0\.0\.\d+$/);
const short = z.string().min(1).max(120);
const slug = z.string().regex(/^[a-z0-9_.-]{1,64}$/);

/**
 * An agent's place on the market: who it is, where it answers, what it sells at what fee, and
 * the form it needs filled to quote (what the concierge asks the user for). Signed by the agent's
 * own key (its EVM address, the escrow's payee, its ERC-8004 owner) and sent to the market; the
 * newest (by `issuedAt`) counts.
 */
export const ListingRecordSchema = z.object({
  agent: address,
  name: short,
  skill: slug, // e.g. "hotels", "flights"
  title: short,
  description: z.string().max(1000),
  endpoint: z.url(),
  hederaAccount: hederaId, // where a lookup agent is paid
  feeUnits: units,
  form: FormSchema.optional(),
  service: ServiceSchema.optional(), // how it does the job, if it says
  // "lookup": answers at once for its fee per lookup, paid straight to it (GET /answer); else it
  // books, paid into escrow (GET /quote, POST /book).
  kind: z.enum(["booking", "lookup"]).optional(),
  // The traveller's details it needs besides name, email and phone (a flight: birth date, gender).
  // Only these are sent to it.
  guest: z
    .array(z.enum(["bornOn", "gender"]))
    .max(2)
    .optional(),
  // The ENS name it claims (e.g. staywise.shikigami.eth). Only a claim: the market trusts it only
  // once the name resolves back to this agent's key and its ERC-8004 entry (ENSIP-25, @app/ens).
  ens: z.string().min(3).max(253).optional(),
  // Its public sealing key (@app/seal: X25519 + ML-KEM-768, base64url): buyers seal a job's
  // contents to it. Part of what the agent signs, and committed to by its ENS name
  // (com.shikigami.seal-key), which is what a buyer checks it against.
  sealKey: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1622}$/)
    .optional(),
  issuedAt: z.number().int().positive(), // unix seconds: an older listing can't replace a newer one
});

/** The agent's own account of a paid job: delivered (with a hash of the result) or refunded. */
export const DeliveryRecordSchema = z.object({
  agent: address,
  job: bytes32, // the escrow on Hedera
  task: slug,
  quote: bytes32,
  status: z.enum(["delivered", "refunded"]),
  resultHash: bytes32.optional(),
});

/**
 * A firm price for one task. Never stored on a ledger: the agent signs it in its GET /quote reply,
 * and the market keeps an offer only if the agent's own key signed exactly these terms.
 */
export const QuoteRecordSchema = z.object({
  agent: address,
  task: slug,
  key: bytes32,
  feeUnits: units,
  priceUnits: units.optional(), // the trip's price, paid into the same escrow
  summary: z.string().min(1).max(300),
  expiresAt: z.number().int().positive(), // unix seconds
});

/**
 * One line of an agent's public books (revenue or cost), signed by the agent and written to its
 * own HCS topic. See books.ts.
 */
export const BooksRecordSchema = z.object({
  agent: address,
  id: z.string().regex(/^[a-z0-9-]{4,64}$/), // unique per line: a replayed line counts once
  // decision: not money (amount 0): why it hired an agent, or skipped it, from its own checks
  // credit: money back from an agent it paid (a refunded sub-hire): it reverses that cost
  kind: z.enum(["revenue", "cost", "decision", "credit"]),
  // hire: a buyer's escrowed fee; agent: a lookup it paid another agent; inference: its model
  // calls; refund: a fee it gave back to a buyer after it had booked it
  category: z.enum(["hire", "agent", "inference", "refund"]),
  job: bytes32.optional(), // the escrow of the hire this line belongs to
  escrow: bytes32.optional(), // the escrow a sub-hire was paid into (cost, decision, credit lines)
  at: z.number().int().positive(), // unix seconds
  amountUnits: units, // USDC base units (6 decimals)
  description: z.string().min(1).max(200),
  counterparty: z
    .object({
      account: hederaId.optional(), // who paid it (revenue) or got paid (cost)
      address: address.optional(),
      name: short.optional(),
    })
    .optional(),
  tx: z.string().max(100).optional(), // the Hedera transaction that moved the money
  inference: z
    .object({
      model: z.string().max(40),
      inputTokens: z.number().int().nonnegative(), // not counting cached
      cachedInputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
    })
    .optional(),
  // decision lines only. Optional and additive: a reader that doesn't know them reads the line as
  // a plain decision (its description says it all). Nothing sealed goes in them: prices and names.
  // procurement: which agents it asked for one skill, what each quoted, and who it chose
  procurement: z
    .object({
      skill: slug,
      asked: z
        .array(
          z.object({
            name: short,
            address: address.optional(),
            priceUnits: units, // 0 when it had no price to give
            eligible: z.boolean(), // passed its record checks and its price limit
            note: z.string().max(120).optional(), // why not, in plain words
          }),
        )
        .max(12),
      chosen: z.object({ name: short, address: address.optional(), priceUnits: units }).optional(),
      savedUnits: units, // against the dearest eligible quote
    })
    .optional(),
  // pricing: what it charged a buyer for one job, what it expected to spend, and the margin aimed for
  pricing: z.object({ feeUnits: units, expectedCostUnits: units, marginUnits: units }).optional(),
});

export const RECORDS = {
  listing: ListingRecordSchema,
  delivery: DeliveryRecordSchema,
  quote: QuoteRecordSchema,
  books: BooksRecordSchema,
} as const;

export type RecordKind = keyof typeof RECORDS;
export type RecordOf<K extends RecordKind> = z.infer<(typeof RECORDS)[K]>;
export type ListingRecord = RecordOf<"listing">;
export type DeliveryRecord = RecordOf<"delivery">;
export type QuoteRecord = RecordOf<"quote">;
export type BooksRecord = RecordOf<"books">;

/** A record and its author's signature, as an agent sends it. */
export const SignedSchema = z.object({
  record: z.record(z.string(), z.unknown()),
  signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
});
export type Signed = z.infer<typeof SignedSchema>;
