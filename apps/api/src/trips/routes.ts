import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { currentUser } from "../auth/current";
import type { Db } from "../db/client";
import { chats, hires, marketDeliveries, marketRatings, marketReceipts } from "../db/schema";
import { show } from "../hiring/routes";
import type { HiringService } from "../hiring/service";
import type { RecordPublisher } from "../records/publisher";

const hashscan = (kind: "transaction" | "contract", id: string) =>
  `https://hashscan.io/testnet/${kind}/${id}`;
const initials = (name: string | null) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0]?.toUpperCase()}.`)
    .join(" ");

/**
 * GET /trips: all your bookings, newest first, across chats. GET /receipts/:id: a booking's proof,
 * public by its unguessable id, for anyone to check: the fee's escrow as Hedera holds it now, the
 * payment, and its records on the market's public topic on Hedera (HCS): the receipt, the agent's
 * own signed delivery, the buyer's rating. Who it's for shows as initials, the reference only in
 * part.
 */
export function tripRoutes(db: Db, hiring: HiringService, pub?: RecordPublisher) {
  const app = new Hono();

  app.get("/trips", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const rows = await db
      .select({ hire: hires, chatTitle: chats.title })
      .from(hires)
      .innerJoin(chats, eq(chats.id, hires.chatId))
      .where(eq(hires.userId, user.id))
      .orderBy(desc(hires.createdAt))
      .limit(50);
    return c.json(rows.map((r) => ({ ...show(r.hire), chatTitle: r.chatTitle })));
  });

  app.get("/receipts/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "not_found" }, 404);
    const [h] = await db.select().from(hires).where(eq(hires.id, id.data));
    if (!h) return c.json({ error: "not_found" }, 404);
    const escrow = h.escrowId
      ? await hiring.registry.getEscrow(h.escrowId as `0x${string}`).catch(() => null)
      : null;
    const job = h.escrowId ?? "";
    const [[receipt], deliveries, [rating]] = await Promise.all([
      db
        .select()
        .from(marketReceipts)
        .where(and(eq(marketReceipts.job, job), eq(marketReceipts.kind, "hire"))),
      db.select().from(marketDeliveries).where(eq(marketDeliveries.escrowId, job)),
      db.select().from(marketRatings).where(eq(marketRatings.hireId, h.id)),
    ]);
    const onTopic = (label: string, r?: { hcsSeq: number | null; hcsTx: string | null }) => {
      const at = pub?.link(r?.hcsSeq, r?.hcsTx);
      return at ? [{ label, url: at.hashscan }] : [];
    };
    return c.json({
      title: h.title,
      agentName: h.agentName,
      feeUnits: h.feeUnits.toString(),
      priceUnits: h.priceUnits?.toString() ?? null,
      card: h.card
        ? {
            last4: h.card.last4,
            merchant: h.card.merchant,
            amount: h.card.amount,
            currency: h.card.currency,
            status: h.card.status,
          }
        : null,
      status: h.status,
      bookedAt: h.createdAt.toISOString(),
      guest: initials(h.guestName),
      bookingRef: h.bookingRef ? `${h.bookingRef.slice(0, 3)}…` : null,
      bookingCancelled: !!h.bookingCancelledAt,
      note: h.note,
      escrow: escrow && {
        state: escrow.state,
        amountUnits: escrow.amount.toString(),
        deliveredAt: escrow.deliveredAt
          ? new Date(Number(escrow.deliveredAt) * 1000).toISOString()
          : null,
        reviewSeconds: escrow.reviewSeconds,
      },
      links: [
        ...(h.payTx
          ? [{ label: "The fee paid into escrow (Hedera)", url: hashscan("transaction", h.payTx) }]
          : []),
        {
          label: "The escrow contract (Hedera)",
          url: hashscan("contract", hiring.registryAddress),
        },
        ...onTopic("Its receipt on the public record (HCS)", receipt),
        ...deliveries.flatMap((d) =>
          onTopic(
            d.status === "delivered"
              ? "The agent's signed delivery (HCS)"
              : "The agent's signed refund (HCS)",
            d,
          ),
        ),
        ...onTopic(`The buyer's ${rating?.score}★ rating (HCS)`, rating),
      ],
    });
  });

  return app;
}
