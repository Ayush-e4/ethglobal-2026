import { and, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { hires, lookups, payRequests, users } from "../db/schema";

// Money that is or was really spent. An undone or never-delivered refunded hire is not; a
// disputed one is (it may still be refunded, but the work was done), and so is a refunded
// hire that had been delivered (it has `reviewUntil`): "get the result, report it, get the refund"
// must not give a free hire each time.
const COUNTED = ["paying", "held", "delivered", "released", "disputed"] as const;
const spentHire = or(
  inArray(hires.status, [...COUNTED]),
  and(eq(hires.status, "refunded"), isNotNull(hires.reviewUntil)),
);

/**
 * "Try the demo" spends from one shared wallet, so demo spending has daily caps: per account and
 * in total. Everything the demo wallet pays counts: an agent's fee and the trip price held with it,
 * lookups, and shops paid in person. Checked before paying; anything over is refused, in words.
 */
export async function demoCapsAllow(
  db: Db,
  userId: string,
  amount: bigint,
  caps: { perUser: bigint; total: bigint },
) {
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const demoUsers = db.select({ id: users.id }).from(users).where(eq(users.isDemo, true));
  const sum = async (byUser: boolean) => {
    const [h] = await db
      .select({
        v: sql<string>`coalesce(sum(${hires.feeUnits} + coalesce(${hires.priceUnits}, 0)), 0)`,
      })
      .from(hires)
      .where(
        and(
          eq(hires.demo, true),
          gte(hires.createdAt, since),
          spentHire,
          ...(byUser ? [eq(hires.userId, userId)] : []),
        ),
      );
    const [l] = await db
      .select({ v: sql<string>`coalesce(sum(${lookups.feeUnits}), 0)` })
      .from(lookups)
      .where(
        and(
          eq(lookups.status, "answered"),
          gte(lookups.createdAt, since),
          byUser ? eq(lookups.userId, userId) : inArray(lookups.userId, demoUsers),
        ),
      );
    const [p] = await db
      .select({ v: sql<string>`coalesce(sum(${payRequests.amountUnits}), 0)` })
      .from(payRequests)
      .where(
        and(
          eq(payRequests.status, "paid"),
          gte(payRequests.createdAt, since),
          byUser
            ? eq(payRequests.payerUserId, userId)
            : inArray(payRequests.payerUserId, demoUsers),
        ),
      );
    return BigInt(h?.v ?? 0) + BigInt(l?.v ?? 0) + BigInt(p?.v ?? 0);
  };
  if ((await sum(true)) + amount > caps.perUser)
    return "This demo account's daily spending is used up. Try again tomorrow.";
  if ((await sum(false)) + amount > caps.total)
    return "The demo's daily budget is used up. Try again tomorrow.";
  return null;
}

/**
 * The cap check and the insert of what it allows, as one step: parallel calls can't both pass the
 * check before either is written down. A transaction-scoped advisory lock (one for the demo, as
 * the total cap spans accounts) makes them take turns; the row is in the sum when the next one
 * looks. Anyone but a demo account is simply inserted. `blocked` is the refusal, in words.
 */
export async function insertUnderCaps<T>(
  db: Db,
  demo: { userId: string; amount: bigint; caps: { perUser: bigint; total: bigint } } | null,
  insert: (tx: Db) => Promise<T>,
): Promise<{ blocked: string } | { row: T }> {
  if (!demo) return { row: await insert(db) };
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    await t.execute(sql`select pg_advisory_xact_lock(hashtext('demo-caps'))`);
    const blocked = await demoCapsAllow(t, demo.userId, demo.amount, demo.caps);
    if (blocked) return { blocked };
    return { row: await insert(t) };
  });
}
