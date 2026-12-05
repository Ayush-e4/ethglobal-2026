import { boolean, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { users } from "./schema";

const at = (name: string) => timestamp(name, { withTimezone: true });

/** A tool a connected server offers, as its last "Test connection" listed it. */
export interface McpToolInfo {
  name: string;
  description: string; // clipped; the server's words, shown as text, never trusted
  readOnly: boolean; // the server says it only reads (its readOnlyHint): a hint, not a promise
}

/**
 * A person's own remote MCP server (docs/mcp-tools.md): the assistant gets it as a hosted `mcp`
 * tool on their requests while it's enabled (at most 3 at a time). `tokenEnc` is the optional
 * auth header value, AES-256-GCM encrypted with MCP_SECRET_KEY (brain/mcp/secret.ts); it is never
 * sent to the app, never logged. `autoTools` are the tools the person said may run without asking;
 * every other tool needs their OK in the chat each time.
 */
export const mcpServers = pgTable(
  "mcp_servers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(), // a-z0-9_, ≤32: the server_label the model sees
    url: text("url").notNull(), // https only, never a private address
    tokenEnc: text("token_enc"), // "v1:<iv>:<ciphertext+tag>", bound to the user and this row
    enabled: boolean("enabled").notNull().default(false),
    allowedTools: text("allowed_tools").array(), // null: every tool the server offers
    autoTools: text("auto_tools").array().notNull().default([]), // may run without asking
    tools: jsonb("tools").$type<McpToolInfo[]>(), // from the last test, for the settings page
    checkedAt: at("checked_at"), // when it was last tested
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("mcp_servers_user_label").on(t.userId, t.label)],
);

export type McpServer = typeof mcpServers.$inferSelect;
