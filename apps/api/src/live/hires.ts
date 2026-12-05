import type { LiveEvent, LiveProof } from "@app/shared";
import { formatUsdc } from "@app/shared";
import { eq, inArray } from "drizzle-orm";
import {
  hires,
  marketDeliveries,
  marketDisputes,
  marketRatings,
  marketReceipts,
  quotes,
} from "../db/schema";
import { agentActors, agentNamed, HEDERA, YOU } from "./actors";
import { contractProof, erc8004Proof, topicProofs, txProofs } from "./links";
import type { LiveSource } from "./types";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : undefined);
const usdc = (units: bigint) => `${formatUsdc(units)} USDC`;
const stars = (n: number) => `${"★".repeat(n)}${"☆".repeat(5 - n)}`;

/**
 * A hire's whole path as events: chosen, paid into escrow, the undo window, delivered, the
 * review window, the payout Hedera schedules itself, then paid (or refunded, or disputed), and
 * the person's rating. Things still to come are "next" events with the same ids, so each one
 * is replaced by the real thing when it happens.
 */
export const hireEvents: LiveSource = async (ctx) => {
  const { db, chatId, net, now } = ctx;
  const rows = await db
    .select({ hire: hires, address: quotes.agentAddress })
    .from(hires)
    .innerJoin(quotes, eq(quotes.key, hires.quoteKey))
    .where(eq(hires.chatId, chatId));
  if (!rows.length) return [];
  const jobs = rows.map((r) => r.hire.escrowId).filter((j): j is string => !!j);
  const ids = rows.map((r) => r.hire.id);
  const [actors, receipts, deliveries, ratings, disputes] = await Promise.all([
    agentActors(
      db,
      rows.map((r) => r.address),
    ),
    jobs.length
      ? db.select().from(marketReceipts).where(inArray(marketReceipts.job, jobs))
      : Promise.resolve([]),
    jobs.length
      ? db.select().from(marketDeliveries).where(inArray(marketDeliveries.escrowId, jobs))
      : Promise.resolve([]),
    db.select().from(marketRatings).where(inArray(marketRatings.hireId, ids)),
    db.select().from(marketDisputes).where(inArray(marketDisputes.hireId, ids)),
  ]);
  const out: LiveEvent[] = [];

  for (const { hire: h, address } of rows) {
    const agent = agentNamed(actors, h.agentName, address);
    const total = h.feeUnits + (h.priceUnits ?? 0n);
    const s = h.status;
    const by = (kind: "delivered" | "refunded") =>
      deliveries.find((d) => d.escrowId === h.escrowId && d.status === kind);
    const delivery = by("delivered");
    const refunded = by("refunded");
    const receipt = receipts.find((r) => r.job === h.escrowId);
    const rating = ratings.find((r) => r.hireId === h.id);
    const dispute = disputes.find((d) => d.hireId === h.id);
    const e = (id: string, ev: Omit<LiveEvent, "id" | "proofs"> & { proofs?: LiveProof[] }) =>
      out.push({ proofs: [], ...ev, id: `${id}:${h.id}` });

    e("hire", {
      at: h.createdAt.toISOString(),
      kind: "hire",
      state: s === "failed" && !h.payTx ? "bad" : "done",
      actor: YOU,
      counterparty: agent,
      label: `You hired ${h.agentName}`,
      detail: h.title,
      amountUnits: total.toString(),
      direction: "out",
      proofs: agent.erc8004Id ? [erc8004Proof(agent.erc8004Id)] : [],
    });
    if (s === "paying") {
      e("escrow", {
        at: h.createdAt.toISOString(),
        kind: "escrow",
        state: "now",
        actor: HEDERA,
        label: "Paying into escrow on Hedera…",
        amountUnits: total.toString(),
        direction: "out",
      });
      continue;
    }
    if (s === "failed" && !h.payTx) {
      e("escrow", {
        at: h.updatedAt.toISOString(),
        kind: "escrow",
        state: "bad",
        actor: HEDERA,
        label: "The payment didn't go through. Nothing was charged.",
        detail: h.note ?? undefined,
      });
      continue;
    }
    e("escrow", {
      at: h.createdAt.toISOString(),
      kind: "escrow",
      state: "done",
      actor: HEDERA,
      counterparty: agent,
      label: `${usdc(total)} held in escrow, not paid yet`,
      detail: "The agent only gets it when the job is done and the review window has passed.",
      amountUnits: total.toString(),
      direction: "out",
      proofs: [
        ...(h.payTx ? txProofs(net, h.payTx, "Escrow payment") : []),
        ...topicProofs(net, receipt?.hcsSeq, receipt?.hcsTx),
        ...(ctx.registry ? [contractProof(net, ctx.registry, "The escrow contract")] : []),
      ],
    });

    if (s === "cancelled") {
      e("undone", {
        at: h.updatedAt.toISOString(),
        kind: "undone",
        state: "done",
        actor: YOU,
        counterparty: agent,
        label: "You undid it: refunded in full, nothing booked",
        amountUnits: total.toString(),
        direction: "in",
      });
      continue;
    }

    const undoOpen = !!h.undoUntil && h.undoUntil > now && s === "held";
    if (h.undoUntil)
      e("undo", {
        at: h.createdAt.toISOString(),
        kind: "undo_window",
        state: undoOpen ? "now" : "done",
        actor: HEDERA,
        label: undoOpen ? "Undo window open" : "Undo window over",
        detail: undoOpen ? "Undo now and nothing is booked." : undefined,
        endsAt: iso(h.undoUntil),
      });

    const wasDelivered = s === "delivered" || s === "released" || s === "disputed" || !!delivery;
    const deliveredAt =
      delivery?.createdAt ??
      (h.reviewUntil && h.reviewUntil < h.updatedAt ? h.reviewUntil : h.updatedAt);
    if (wasDelivered) {
      e("delivered", {
        at: deliveredAt.toISOString(),
        kind: "delivered",
        state: "done",
        actor: agent,
        label: `${h.agentName} delivered`,
        detail: h.bookingRef ? `Booking reference ${h.bookingRef}` : h.title,
        proofs: topicProofs(net, delivery?.hcsSeq, delivery?.hcsTx, "Signed delivery"),
      });
    } else if (s === "held") {
      e("delivered", {
        at: iso(h.undoUntil) ?? now.toISOString(),
        kind: "delivered",
        state: "next",
        actor: agent,
        label: `${h.agentName} does the job when the undo window ends`,
      });
    }

    const reviewOpen = !!h.reviewUntil && h.reviewUntil > now && s === "delivered";
    if (wasDelivered || s === "held") {
      const state =
        s === "disputed" ? "bad" : wasDelivered ? (reviewOpen ? "now" : "done") : "next";
      e("review", {
        at: wasDelivered ? deliveredAt.toISOString() : (iso(h.undoUntil) ?? now.toISOString()),
        kind: "review_window",
        state,
        actor: YOU,
        label: reviewOpen
          ? "Review window open"
          : wasDelivered
            ? "Review window"
            : "Then a review window",
        detail: reviewOpen ? "Report a problem and the money stays frozen." : undefined,
        endsAt: iso(h.reviewUntil),
      });
      e("payout_scheduled", {
        at: wasDelivered ? deliveredAt.toISOString() : (iso(h.undoUntil) ?? now.toISOString()),
        kind: "payout_scheduled",
        state: wasDelivered && s !== "disputed" ? "done" : s === "disputed" ? "bad" : "next",
        actor: HEDERA,
        counterparty: agent,
        label:
          s === "disputed"
            ? "Payout on hold: a problem was reported"
            : "Hedera schedules the payout itself (HIP-1215)",
        detail: "No server, no bot: the network sends the money when the review ends.",
        endsAt: iso(h.reviewUntil),
        proofs: ctx.registry ? [contractProof(net, ctx.registry, "The escrow contract")] : [],
      });
    }
    if (s === "released")
      e("payout_paid", {
        at: (h.reviewUntil ?? h.updatedAt).toISOString(),
        kind: "payout_paid",
        state: "done",
        actor: HEDERA,
        counterparty: agent,
        label: `Hedera paid ${h.agentName} ${usdc(total)}`,
        amountUnits: total.toString(),
        direction: "out",
      });
    else if (s === "held" || s === "delivered")
      e("payout_paid", {
        at: iso(h.reviewUntil) ?? iso(h.undoUntil) ?? now.toISOString(),
        kind: "payout_paid",
        state: "next",
        actor: HEDERA,
        counterparty: agent,
        label: `Hedera pays ${h.agentName} ${usdc(total)}`,
        amountUnits: total.toString(),
        direction: "out",
      });

    if (dispute)
      e("dispute", {
        at: dispute.createdAt.toISOString(),
        kind: "dispute",
        state: dispute.outcome === "refunded" ? "done" : "bad",
        actor: YOU,
        counterparty: agent,
        label:
          dispute.outcome === "refunded" ? "Problem settled: refunded" : "You reported a problem",
        detail: dispute.reason.replace("_", " "),
        proofs: topicProofs(net, dispute.hcsSeq, dispute.hcsTx),
      });
    if (s === "refunded")
      e("refund", {
        at: h.updatedAt.toISOString(),
        kind: "refund",
        state: "done",
        actor: HEDERA,
        counterparty: agent,
        label: `${h.agentName} gave it back: ${usdc(total)} refunded`,
        detail: h.note ?? undefined,
        amountUnits: total.toString(),
        direction: "in",
        proofs: refunded ? topicProofs(net, refunded.hcsSeq, refunded.hcsTx) : [],
      });
    if (rating)
      e("rating", {
        at: rating.updatedAt.toISOString(),
        kind: "rating",
        state: "done",
        actor: YOU,
        counterparty: agent,
        label: `You rated ${h.agentName} ${stars(rating.score)}`,
        detail: "Public, and sent to the agent's ERC-8004 reputation.",
        proofs: [
          ...topicProofs(net, rating.hcsSeq, rating.hcsTx),
          ...(rating.erc8004Tx ? txProofs(net, rating.erc8004Tx, "ERC-8004 feedback") : []),
        ],
      });
  }
  return out;
};
