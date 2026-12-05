import { MandateClient, tokenIdToEvmAddress } from "@app/mandates";
import { formatUsdc } from "@app/shared";
import { HederaIds } from "@app/x402";
import { and, eq, gt } from "drizzle-orm";
import { privateKeyToAccount } from "viem/accounts";
import type { Db } from "../db/client";
import { type Hire, hires, type Limit, quotes, type User } from "../db/schema";
import { inPersonPayer } from "../inperson/pay";
import type { Receipt } from "../records/store";
import { buyerKeys } from "../seal/buyer";
import type { SealKey } from "../seal/keys";
import { type Guest, type GuestGate, guestFor } from "../travellers/service";
import { browseApprovals } from "./approvals";
import { cancelBooking } from "./cancel-booking";
import { demoCapsAllow, insertUnderCaps } from "./caps";
import type { HiringConfig } from "./config";
import { type DisputeHook, type DisputeReason, disputeHire } from "./disputes";
import { HireError } from "./errors";
import {
  demoLimitFor,
  LIMIT_TERMS,
  type LimitTerms,
  limitParams,
  liveLimit,
  NeedsLimit,
} from "./limits";
import { lookupAsker } from "./lookups";
import { AgentRefused, PayError, payAgent, TEST_TRAVELLER } from "./pay";

const USDC_TESTNET = "0.0.429274";

export { HireError } from "./errors";

/**
 * Hiring, the one way money moves from the app: the hire is written down first, then the chat's
 * limit is found or made, then the AI pays over x402 into escrow. Every surface (web, Telegram,
 * Claude) calls this; the follower takes it from there (follow.ts).
 */
/** A passkey account's own Face ID wallet, as the wallet service shows it. */
export type OwnWallet = (
  userId: string,
) => Promise<{ address: string; hederaId: string | null; status: string } | null>;

export function hiringService(
  db: Db,
  cfg: HiringConfig,
  ownWallet?: OwnWallet,
  gates: {
    guest?: GuestGate; // who it's for, when the agent books in someone's name (asked first)
    onDispute?: DisputeHook; // a reported problem, for the public record
    onPaid?: (receipt: Receipt) => void; // every payment, for the public record (HCS)
    // Before paying an agent: why not, in words (its ENS name isn't proven to be it), or null.
    verifyAgent?: (agentAddress: string) => Promise<string | null>;
    // The key to seal a job to, if the agent has one (ENS-verified when it can be): see seal/keys.ts.
    sealKey?: (agentAddress: string) => Promise<SealKey>;
  } = {},
) {
  const registry = new MandateClient(cfg.registry);
  const ids = new HederaIds(cfg.mirrorUrl);
  const concierge = privateKeyToAccount(cfg.conciergeKey);
  const buyer = buyerKeys(cfg.conciergeKey);
  const demoOwner = privateKeyToAccount(`0x${cfg.demoWallet.key}`);
  const token = tokenIdToEvmAddress(process.env.USDC_TOKEN_ID || USDC_TESTNET);
  const save = async (id: string, changes: Partial<Hire>) => {
    await db
      .update(hires)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(hires.id, id));
  };

  return {
    registry,

    async hire(
      user: User,
      chatId: string,
      quoteKey: string,
    ): Promise<Hire & { sealed?: "verified" | "unverified" }> {
      const [quote] = await db
        .select()
        .from(quotes)
        .where(
          and(
            eq(quotes.key, quoteKey),
            eq(quotes.chatId, chatId),
            gt(quotes.expiresAt, new Date()),
          ),
        )
        .limit(1);
      if (!quote)
        throw new HireError(
          "That quote has expired or isn't from this chat. Ask for fresh prices.",
        );
      // The agent's ENS name must really be this agent (name → ERC-8004 → its key): nothing is
      // paid to one whose name contradicts its identity.
      const refused = await gates.verifyAgent?.(quote.agentAddress);
      if (refused) throw new HireError(refused);
      // An agent that publishes a sealing key gets the booking sealed to it. If its ENS name
      // commits to a different key, nothing is sent and nothing is paid.
      const seal = (await gates.sealKey?.(quote.agentAddress).catch(() => null)) ?? {
        status: "none" as const,
      };
      if (seal.status === "mismatch")
        throw new HireError(
          `${quote.agentName}'s sealing key is not the one its ENS name commits to, so nothing was sent. Nothing was charged.`,
        );
      // Demo accounts spend from the shared demo wallet, within daily caps. Passkey accounts
      // spend from their own Face ID wallet, through a limit they approved for this agent here.
      const demo = user.isDemo;
      // What's paid: the agent's fee, plus the trip price when it's held in escrow too.
      const total = quote.feeUnits + (quote.priceUnits ?? 0n);
      const blocked = demo ? await demoCapsAllow(db, user.id, total, cfg.caps) : null;
      if (blocked) throw new HireError(blocked);
      // Who it's for, asked only when the agent books in someone's name (its listing asks for a
      // guest: a hotel, a flight). Most jobs need nobody's details, so there's no traveller step.
      const needs = quote.guestFields;
      const guest: Guest | null = needs.length
        ? ((await gates.guest?.(user, chatId, {
            key: quoteKey,
            agentName: quote.agentName,
            summary: quote.summary,
          })) ?? TEST_TRAVELLER)
        : null;
      // POST /book always carries a guest: a job for nobody gets the test placeholder, never a
      // real person's details.
      const sent = guestFor(guest ?? TEST_TRAVELLER, needs); // only what this agent needs
      const payee = quote.agentAddress as `0x${string}`;
      let own: Limit | null = null;
      if (!demo) {
        const w = await ownWallet?.(user.id);
        if (w?.status !== "ready" || !w.hederaId)
          throw new HireError("Your Face ID wallet is still being set up. Try again in a moment.");
        own = await liveLimit(db, registry, chatId, payee, total, w.address);
        if (!own)
          throw new NeedsLimit({
            type: "limit",
            agentName: quote.agentName,
            payee,
            budgetUnits: LIMIT_TERMS.budget.toString(),
            capUnits: LIMIT_TERMS.cap.toString(),
            hours: LIMIT_TERMS.hours,
            reply: `Limit approved. Hire ${quote.agentName}: ${quote.summary} (quote ${quoteKey.slice(0, 10)})`,
          });
      }

      // The caps are checked again, with the insert, as one step: parallel hires can't both pass.
      const placed = await insertUnderCaps(
        db,
        demo ? { userId: user.id, amount: total, caps: cfg.caps } : null,
        async (tx) =>
          (
            await tx
              .insert(hires)
              .values({
                chatId,
                userId: user.id,
                quoteKey,
                agentName: quote.agentName,
                title: quote.summary,
                feeUnits: quote.feeUnits,
                priceUnits: quote.priceUnits,
                demo,
                guestName: guest ? `${guest.firstName} ${guest.lastName}` : null,
                guestEmail: guest?.email ?? null,
              })
              .returning()
          )[0],
      );
      if ("blocked" in placed) throw new HireError(placed.blocked);
      const hire = placed.row;
      if (!hire) throw new Error("could not save the hire");
      try {
        const limit =
          own ??
          (await demoLimitFor(
            {
              db,
              registry,
              owner: demoOwner,
              ownerAccount: cfg.demoWallet.id,
              concierge: concierge.address,
              token,
            },
            chatId,
            payee,
            total,
          ));
        const paid = await payAgent({
          registry,
          ids,
          concierge,
          mandateId: limit.mandateId,
          ownerAccount: limit.ownerAccount,
          endpoint: quote.endpoint,
          quoteKey,
          guest: sent,
          ...(seal.key ? { sealed: { agentKey: seal.key, replyKey: buyer.forHire(hire.id) } } : {}),
          expect: { maxAmount: total, payee },
        });
        const changes = {
          status: "held" as const,
          ...{ escrowId: paid.escrowId, payTx: paid.payTx },
          ...{ jobUrl: paid.jobUrl, jobToken: paid.jobToken },
          undoUntil: new Date(paid.startsAt * 1000),
        };
        await save(hire.id, changes);
        // Anyone can check it: a receipt on the public topic pointing at the Hedera transaction.
        gates.onPaid?.({
          job: paid.escrowId,
          task: `hire-${hire.id.slice(0, 8)}`,
          mandateId: limit.mandateId.toString(),
          payer: limit.ownerAccount,
          payTo: cfg.registryId, // held in escrow until the agent delivers
          amountUnits: total.toString(),
          hederaTx: paid.payTx,
        });
        return {
          ...hire,
          ...changes,
          ...(seal.key ? { sealed: seal.status === "verified" ? "verified" : "unverified" } : {}),
        } as Hire & { sealed?: "verified" | "unverified" };
      } catch (err) {
        const note = err instanceof PayError ? `payment refused: ${err.message}` : "payment failed";
        console.error(`hire ${hire.id.slice(0, 8)}: ${note}: ${String(err).slice(0, 240)}`);
        await save(hire.id, { status: "failed", note });
        if (err instanceof AgentRefused)
          throw new HireError(`${quote.agentName}: ${err.message} Nothing was charged.`);
        throw new HireError(`${quote.agentName} couldn't be paid (${note}). Nothing was charged.`);
      }
    },

    /** Undo: the fee goes back on the limit before the window ends. Nothing is booked. */
    async cancel(user: User, chatId: string, hireId: string): Promise<Hire> {
      const [hire] = await db
        .select()
        .from(hires)
        .where(and(eq(hires.id, hireId), eq(hires.chatId, chatId), eq(hires.userId, user.id)))
        .limit(1);
      if (!hire?.escrowId) throw new HireError("No such hire.");
      if (hire.status !== "held" || !hire.undoUntil || hire.undoUntil <= new Date()) {
        throw new HireError("Too late to undo: the agent has started.");
      }
      // The concierge undoes it: it's the AI key on every limit (the escrow lets the owner or the
      // AI cancel during the window), so this works for Face ID wallets' limits too, no Face ID.
      // Marked first: the follower may look while Hedera is refunding, and must not take it for
      // the agent giving up.
      await save(hire.id, { note: "undoing" });
      await registry.cancel(concierge, hire.escrowId as `0x${string}`).catch(async (err) => {
        await save(hire.id, { note: null });
        // Hedera refused it: the window closed before it landed (a slow network). Say so.
        if (String(err).includes("reverted") || (hire.undoUntil && hire.undoUntil <= new Date()))
          throw new HireError("Too late to undo: the window closed and the agent has started.");
        throw err;
      });
      const changes = {
        status: "cancelled" as const,
        note: `undone: ${formatUsdc(hire.feeUnits)} USDC back on the limit`,
      };
      await save(hire.id, changes);
      return { ...hire, ...changes };
    },

    /** Cancel a booked stay at the hotel, after the undo window (cancel-booking.ts). */
    cancelBooking: (user: User, chatId: string, hireId: string) =>
      cancelBooking({ db, concierge }, user, chatId, hireId),

    /** Report a problem with a delivered booking, within its review window (disputes.ts). */
    dispute: (user: User, chatId: string, hireId: string, reason: DisputeReason) =>
      disputeHire(
        { db, registry, concierge, onDispute: gates.onDispute },
        user,
        chatId,
        hireId,
        reason,
      ),

    /** What a browsing agent asks before it submits or sends, and the user's answers (approvals.ts). */
    approvals: browseApprovals({ db, concierge }),

    list: (chatId: string) => db.select().from(hires).where(eq(hires.chatId, chatId)),

    /** Ask a lookup agent: its small fee is paid straight to it, the answer comes back (lookups.ts). */
    ask: (
      (asker) =>
      async (...a: Parameters<typeof asker>) => {
        const refused = await gates.verifyAgent?.(a[2].agent);
        if (refused) throw new HireError(refused);
        return asker(...a);
      }
    )(
      lookupAsker({
        onPaid: gates.onPaid,
        db,
        registry,
        ids,
        concierge,
        token,
        demo: { owner: demoOwner, accountId: cfg.demoWallet.id, caps: cfg.caps },
        ownWallet,
        sealKey: gates.sealKey,
      }),
    ),

    /** Paying a merchant in person, from a Live QR or a chirp (../inperson/pay.ts). */
    inPerson: inPersonPayer({
      onPaid: gates.onPaid,
      db,
      registry,
      ids,
      concierge,
      token,
      demo: { owner: demoOwner, accountId: cfg.demoWallet.id, caps: cfg.caps },
      ownWallet,
    }),

    /** A new limit's terms for this agent, and where the registry is (for Face ID approvals). */
    newLimit: (payee: `0x${string}`, terms: LimitTerms = LIMIT_TERMS) =>
      limitParams(concierge.address, token, payee, terms),
    registryAddress: cfg.registry,
  };
}

export type HiringService = ReturnType<typeof hiringService>;
