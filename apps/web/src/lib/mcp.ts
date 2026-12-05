import { MCP_LABEL } from "@app/shared";

/**
 * Connected tools (MCP): the person's own remote MCP servers, as GET /settings/mcp shows them
 * (docs/mcp-tools.md). A token is never sent back: only whether one is saved.
 */

/** A tool the server offered when it was last tested. */
export interface McpToolView {
  name: string;
  description: string; // the server's words: shown as text, never trusted
  readOnly: boolean; // the server says it only reads (a hint)
}

export interface McpServerView {
  id: string;
  label: string;
  url: string;
  hasToken: boolean;
  enabled: boolean;
  allowedTools: string[] | null;
  autoTools: string[]; // may run without asking
  tools: McpToolView[] | null; // null until tested
  checkedAt: string | null;
  createdAt: string;
}

export interface McpList {
  servers: McpServerView[];
  canStoreTokens: boolean; // false: the server has no MCP_SECRET_KEY, so no tokens
  maxEnabled: number;
}

/** POST /settings/mcp/:id/test: the server with its tools, or why it couldn't be reached. */
export type McpTest = { ok: true; server: McpServerView } | { ok: false; message: string };

/** A name the assistant can use for a server: lowercase letters, digits and _, up to 32. */
export const labelProblem = (label: string): string | null =>
  !label
    ? "Give it a short name."
    : MCP_LABEL.test(label)
      ? null
      : "Use lowercase letters, digits and _ only (up to 32).";

/** "Wiki Tools!" → "wiki_tools": a starting point while the person types a name. */
export const toLabel = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);

/** Only https addresses can be connected (the server checks the rest). */
export const urlProblem = (url: string): string | null => {
  if (!url) return "Paste the server's address.";
  try {
    return new URL(url).protocol === "https:" ? null : "Use an https:// address.";
  } catch {
    return "That isn't a web address.";
  }
};

/** The host, for the list: "mcp.example.com". */
export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** The autoTools list with one tool switched on or off, sorted. */
export const toggled = (list: string[], tool: string, on: boolean) =>
  [...new Set(on ? [...list, tool] : list.filter((t) => t !== tool))].sort();
