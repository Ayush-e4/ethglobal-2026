import type { Card, ConciergeEvent, McpApprovalCard } from "@app/shared";
import type { Db } from "../../db/client";
import type { Turn } from "../deps";
import { approvalCards, mcpCalls, readMcp } from "../mcp/items";
import type { Item } from "../types";
import { recordMcpCalls } from "../usage";

/**
 * What one response did with the person's own MCP servers (docs/mcp-tools.md): the tools that
 * ran are recorded (the caps count them); anything a server wrote marks the turn untrusted, and
 * no payment may follow in it (like a web page); approval requests become cards, and the turn
 * then ends to wait for the person's answer. Returns how many calls ran and the cards made.
 */
export async function afterMcp(
  db: Db,
  turn: Turn,
  output: Item[],
  io: { emit: (e: ConciergeEvent) => void; cards: Card[] },
): Promise<{ used: number; asks: McpApprovalCard[] }> {
  const calls = mcpCalls(output);
  await recordMcpCalls(db, { userId: turn.user.id, chatId: turn.chatId }, calls);
  if (readMcp(output)) {
    turn.untrusted = true;
    turn.readWeb = true;
  }
  const asks = approvalCards(output);
  for (const card of asks) {
    io.cards.push(card);
    io.emit({ type: "card", card });
  }
  return { used: calls.length, asks };
}
