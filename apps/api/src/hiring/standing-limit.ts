import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { standingOrders } from "../db/schema";

/** The person's standing order in this chat for this agent, if it can still use a limit. */
export async function standingFor(
  db: Db,
  userId: string,
  chatId: string,
  id: string,
  payee: string,
) {
  const [o] = await db
    .select()
    .from(standingOrders)
    .where(
      and(
        eq(standingOrders.id, id),
        eq(standingOrders.userId, userId),
        eq(standingOrders.chatId, chatId),
        eq(standingOrders.agentAddress, payee.toLowerCase()),
        inArray(standingOrders.status, ["proposed", "active", "paused"]),
      ),
    );
  return o ?? null;
}
