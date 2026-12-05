import { z } from "zod";

/**
 * The person's own tools (remote MCP servers they connected in Settings): what the chat shows when
 * the assistant wants to run one that needs their OK, and the answer the app sends back.
 * docs/mcp-tools.md has the whole flow.
 */

/** A server's label, as the person named it and the model sees it: a-z, 0-9 and _, up to 32. */
export const MCP_LABEL = /^[a-z0-9_]{1,32}$/;

/** An approval request's id, as the Responses API makes it ("mcpr_…"). */
const REQUEST_ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The assistant wants to run a tool on one of the person's connected servers and that tool needs
 * their OK. Approve or Decline sends a message carrying `mcpApproval` (below); only the latest
 * reply's card can be answered. `arguments` is a preview (clipped), as the model wrote it.
 */
export const McpApprovalCardSchema = z.object({
  type: z.literal("mcp_approval"),
  requestId: z.string().regex(REQUEST_ID),
  server: z.string().regex(MCP_LABEL),
  tool: z.string().min(1).max(128),
  arguments: z.string().max(600),
});
export type McpApprovalCard = z.infer<typeof McpApprovalCardSchema>;

/** The person's answer to an approval card, sent with the message (`POST /chats/:id/messages`). */
export const McpApprovalSchema = z.object({
  requestId: z.string().regex(REQUEST_ID),
  approve: z.boolean(),
});
export type McpApproval = z.infer<typeof McpApprovalSchema>;

/** The words saved as the person's message for an answer (the server sets them, the app shows them). */
export const mcpApprovalText = (server: string, tool: string, approve: boolean) =>
  approve ? `Yes, run ${tool} on ${server}.` : `No, don't run ${tool} on ${server}.`;
