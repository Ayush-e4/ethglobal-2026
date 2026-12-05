import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { type McpServer, type McpToolInfo, mcpServers } from "../../db/schema";
import { openSecret, sealSecret } from "./secret";
import { MAX_ENABLED, MAX_SERVERS, type McpDeps } from "./types";

/** What the app sees of a server: never the token, only whether there is one. */
export const serverView = (s: McpServer) => ({
  id: s.id,
  label: s.label,
  url: s.url,
  hasToken: !!s.tokenEnc,
  enabled: s.enabled,
  allowedTools: s.allowedTools,
  autoTools: s.autoTools,
  tools: s.tools ?? null,
  checkedAt: s.checkedAt,
  createdAt: s.createdAt,
});

export interface NewServer {
  label: string;
  url: string; // already checked (url.ts)
  token?: string | null;
  allowedTools?: string[] | null;
}

export interface ServerPatch {
  label?: string;
  url?: string; // already checked
  token?: string | null; // null clears it
  enabled?: boolean;
  allowedTools?: string[] | null;
  autoTools?: string[];
}

export type StoreError = "label_taken" | "too_many" | "too_many_enabled" | "no_key" | "not_found";

const uniq = (xs: string[]) => [...new Set(xs)].sort();

/** A person's connected MCP servers. Every read and write is scoped to the owner. */
export function mcpStore(db: Db, deps: McpDeps) {
  const mine = (userId: string, id: string) =>
    and(eq(mcpServers.userId, userId), eq(mcpServers.id, id));
  const get = async (userId: string, id: string) =>
    (await db.select().from(mcpServers).where(mine(userId, id)))[0] ?? null;
  const count = async (userId: string, enabledOnly: boolean) => {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(mcpServers)
      .where(
        and(eq(mcpServers.userId, userId), enabledOnly ? eq(mcpServers.enabled, true) : undefined),
      );
    return r?.n ?? 0;
  };
  const labelTaken = async (userId: string, label: string, except?: string) => {
    const rows = await db
      .select({ id: mcpServers.id })
      .from(mcpServers)
      .where(and(eq(mcpServers.userId, userId), eq(mcpServers.label, label)));
    return rows.some((r) => r.id !== except);
  };

  return {
    get,
    list: (userId: string) =>
      db
        .select()
        .from(mcpServers)
        .where(eq(mcpServers.userId, userId))
        .orderBy(asc(mcpServers.label)),

    /** The servers on this person's requests: enabled, at most 3, in label order (stable). */
    enabled: (userId: string) =>
      db
        .select()
        .from(mcpServers)
        .where(and(eq(mcpServers.userId, userId), eq(mcpServers.enabled, true)))
        .orderBy(asc(mcpServers.label))
        .limit(MAX_ENABLED),

    /** The auth header value, or null (none, or it can't be opened with the current key). */
    token: (s: McpServer) => openSecret(deps.key, s.tokenEnc, s.userId, s.id),

    async create(userId: string, n: NewServer): Promise<McpServer | StoreError> {
      if (n.token && !deps.key) return "no_key";
      if ((await count(userId, false)) >= MAX_SERVERS) return "too_many";
      if (await labelTaken(userId, n.label)) return "label_taken";
      const id = randomUUID();
      const [row] = await db
        .insert(mcpServers)
        .values({
          id,
          userId,
          label: n.label,
          url: n.url,
          tokenEnc: n.token && deps.key ? sealSecret(deps.key, n.token, userId, id) : null,
          allowedTools: n.allowedTools?.length ? uniq(n.allowedTools) : null,
        })
        .onConflictDoNothing()
        .returning();
      return row ?? "label_taken";
    },

    async update(userId: string, id: string, p: ServerPatch): Promise<McpServer | StoreError> {
      const row = await get(userId, id);
      if (!row) return "not_found";
      if (p.token && !deps.key) return "no_key";
      if (p.label && p.label !== row.label && (await labelTaken(userId, p.label, id)))
        return "label_taken";
      if (p.enabled && !row.enabled && (await count(userId, true)) >= MAX_ENABLED)
        return "too_many_enabled";
      const set: Partial<typeof mcpServers.$inferInsert> = { updatedAt: new Date() };
      if (p.label !== undefined) set.label = p.label;
      if (p.url !== undefined && p.url !== row.url) {
        set.url = p.url;
        set.tools = null; // a new address: test it again
        set.checkedAt = null;
      }
      if (p.token === null) set.tokenEnc = null;
      else if (p.token && deps.key) set.tokenEnc = sealSecret(deps.key, p.token, userId, id);
      if (p.enabled !== undefined) set.enabled = p.enabled;
      if (p.allowedTools !== undefined)
        set.allowedTools = p.allowedTools?.length ? uniq(p.allowedTools) : null;
      if (p.autoTools !== undefined) set.autoTools = uniq(p.autoTools);
      const [saved] = await db.update(mcpServers).set(set).where(mine(userId, id)).returning();
      return saved ?? "not_found";
    },

    async remove(userId: string, id: string): Promise<boolean> {
      const gone = await db.delete(mcpServers).where(mine(userId, id)).returning();
      return gone.length > 0;
    },

    /** What a test connection found: kept for the settings page's per-tool switches. */
    async saveTools(userId: string, id: string, tools: McpToolInfo[]) {
      const [saved] = await db
        .update(mcpServers)
        .set({ tools, checkedAt: new Date() })
        .where(mine(userId, id))
        .returning();
      return saved ?? null;
    },
  };
}

export type McpStore = ReturnType<typeof mcpStore>;
