import { type McpApproval, mcpApprovalText } from "@app/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { mcpServers, messageItems, messages } from "../../db/schema";

/**
 * The approval request an Approve / Decline answers, if it can still be answered: it's in the
 * chat's latest message (a reply that stopped to ask; once anything else is said, the request is
 * settled as declined), and its server is still one of the person's enabled ones. The caller has
 * already checked the chat is theirs.
 */
export async function pendingApproval(
  db: Db,
  userId: string,
  chatId: string,
  requestId: string,
): Promise<{ server: string; tool: string } | null> {
  const [last] = await db
    .select({ id: messages.id, role: messages.role })
    .from(messages)
    .where(eq(messages.chatId, chatId))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  if (last?.role !== "assistant") return null;
  const want = { type: "mcp_approval_request", id: requestId };
  const [row] = await db
    .select({ item: messageItems.item })
    .from(messageItems)
    .where(
      and(
        eq(messageItems.messageId, last.id),
        sql`${messageItems.item} @> ${JSON.stringify(want)}::jsonb`,
      ),
    )
    .limit(1);
  const server = typeof row?.item.server_label === "string" ? row.item.server_label : "";
  const tool = typeof row?.item.name === "string" ? row.item.name : "";
  if (!server || !tool) return null;
  const [on] = await db
    .select({ id: mcpServers.id })
    .from(mcpServers)
    .where(
      and(
        eq(mcpServers.userId, userId),
        eq(mcpServers.label, server),
        eq(mcpServers.enabled, true),
      ),
    )
    .limit(1);
  return on ? { server, tool } : null;
}

/** An answer to a request that can't be answered any more (or is being answered right now). */
export class ApprovalExpired extends Error {
  constructor() {
    super("That request is no longer waiting. Ask again.");
  }
}

const answering = new Set<string>(); // one API process: two quick taps can't both answer

/**
 * Checks an Approve / Decline and holds the request while its message is saved (`release` after).
 * `expired`: it can't be answered (not pending, or another tap has it); the caller still lets a
 * retry of an earlier send attach to its turn. `text`: the words saved as the person's message.
 */
export async function claimApproval(
  db: Db,
  userId: string,
  chatId: string,
  a: McpApproval,
): Promise<{ expired: boolean; text: string; release: () => void }> {
  const key = `${chatId}:${a.requestId}`;
  if (answering.has(key)) return { expired: true, text: "", release: () => {} };
  answering.add(key);
  const release = () => answering.delete(key);
  try {
    const ask = await pendingApproval(db, userId, chatId, a.requestId);
    if (!ask) return { expired: true, text: "", release };
    return { expired: false, text: mcpApprovalText(ask.server, ask.tool, a.approve), release };
  } catch (err) {
    release();
    throw err;
  }
}
