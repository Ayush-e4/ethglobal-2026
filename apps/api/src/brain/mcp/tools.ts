import type { McpServer } from "../../db/schema";
import type { McpStore } from "./store";

/** The hosted `mcp` tool for one server, as the Responses API takes it. */
export type McpTool = Record<string, unknown> & { type: "mcp"; server_label: string };

/** A pasted token, as an Authorization header: "Bearer …" unless it already names a scheme. */
export const authValue = (token: string) =>
  /^(bearer|basic|token)\s+\S/i.test(token.trim()) ? token.trim() : `Bearer ${token.trim()}`;

/**
 * One server as a hosted `mcp` tool. The same settings always give the same bytes (keys in a
 * fixed order, lists sorted), so a person's tool list, and the prompt cache with it, only change
 * when they change their settings. Every tool needs the person's OK in the chat unless they
 * marked it "can run without asking" (`autoTools`).
 */
export function mcpTool(s: McpServer, token: string | null): McpTool {
  const allowed = s.allowedTools?.length ? [...new Set(s.allowedTools)].sort() : null;
  const auto = [...new Set(s.autoTools)].filter((t) => !allowed || allowed.includes(t)).sort();
  const all = allowed && auto.length === allowed.length;
  return {
    type: "mcp",
    server_label: s.label,
    server_url: s.url,
    ...(token ? { headers: { Authorization: authValue(token) } } : {}),
    ...(allowed ? { allowed_tools: allowed } : {}),
    require_approval: all ? "never" : auto.length ? { never: { tool_names: auto } } : "always",
  };
}

/**
 * The person's servers as tools, for every round of their turns: enabled ones only, at most 3, in
 * label order. A server whose token can't be opened (MCP_SECRET_KEY changed or unset) is left out
 * rather than sent without it.
 */
export async function personTools(store: McpStore, userId: string): Promise<McpTool[]> {
  const rows = await store.enabled(userId);
  return rows.flatMap((s) => {
    const token = store.token(s);
    if (s.tokenEnc && !token) return [];
    return [mcpTool(s, token)];
  });
}
