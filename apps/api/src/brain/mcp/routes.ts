import { MCP_LABEL } from "@app/shared";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { currentUser } from "../../auth/current";
import { rateLimit } from "../../auth/rate-limit";
import type { Db } from "../../db/client";
import { listServerTools } from "./probe";
import { type McpStore, type StoreError, serverView } from "./store";
import { MAX_ENABLED, MAX_SERVERS, type McpDeps } from "./types";
import { checkMcpUrl } from "./url";

const toolName = z.string().trim().min(1).max(128);
const token = z.string().trim().min(1).max(4000);
const Create = z.object({
  label: z.string().trim().regex(MCP_LABEL),
  url: z.string().trim().min(1).max(500),
  token: token.optional(),
  allowedTools: z.array(toolName).max(100).nullable().optional(),
});
const Patch = z
  .object({
    label: z.string().trim().regex(MCP_LABEL),
    url: z.string().trim().min(1).max(500),
    token: token.nullable(), // null removes it
    enabled: z.boolean(),
    allowedTools: z.array(toolName).max(100).nullable(),
    autoTools: z.array(toolName).max(100),
  })
  .partial()
  .strict();

const ERRORS: Record<StoreError, [ContentfulStatusCode, string]> = {
  label_taken: [409, "You already have a server with that name."],
  too_many: [409, `You can connect up to ${MAX_SERVERS} servers.`],
  too_many_enabled: [409, `Up to ${MAX_ENABLED} servers can be on at a time. Turn one off first.`],
  no_key: [503, "Saving tokens isn't set up on this server yet."],
  not_found: [404, "Not found."],
};

const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

/**
 * The person's own MCP servers (Settings → Connected tools): list, add, change, remove, and test
 * (lists the server's tools, so they see what it offers before turning it on). Owner only; a token
 * is accepted, stored encrypted, and never returned: only `hasToken`.
 */
export function mcpRoutes(db: Db, store: McpStore, deps: McpDeps) {
  const app = new Hono();
  const testsAllowed = rateLimit(10, 60_000); // per person: each test calls out to their server

  app.get("/settings/mcp", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const servers = (await store.list(user.id)).map(serverView);
    return c.json({ servers, canStoreTokens: !!deps.key, maxEnabled: MAX_ENABLED });
  });

  app.post("/settings/mcp", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const body = Create.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    const url = await checkMcpUrl(body.data.url, deps.lookup);
    if ("error" in url) return c.json({ error: "bad_url", message: url.error }, 400);
    const made = await store.create(user.id, { ...body.data, url: url.url });
    if (typeof made === "string")
      return c.json({ error: made, message: ERRORS[made][1] }, ERRORS[made][0]);
    return c.json(serverView(made), 201);
  });

  app.patch("/settings/mcp/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const id = c.req.param("id");
    if (!isId(id)) return c.json({ error: "not_found" }, 404);
    const body = Patch.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    let url: string | undefined;
    if (body.data.url !== undefined) {
      const checked = await checkMcpUrl(body.data.url, deps.lookup);
      if ("error" in checked) return c.json({ error: "bad_url", message: checked.error }, 400);
      url = checked.url;
    }
    const saved = await store.update(user.id, id, { ...body.data, url });
    if (typeof saved === "string")
      return c.json({ error: saved, message: ERRORS[saved][1] }, ERRORS[saved][0]);
    return c.json(serverView(saved));
  });

  app.delete("/settings/mcp/:id", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const id = c.req.param("id");
    const gone = isId(id) && (await store.remove(user.id, id));
    return gone ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  app.post("/settings/mcp/:id/test", async (c) => {
    const user = await currentUser(db, c);
    if (!user) return c.json({ error: "signed_out" }, 401);
    const id = c.req.param("id");
    const row = isId(id) ? await store.get(user.id, id) : null;
    if (!row) return c.json({ error: "not_found" }, 404);
    if (!testsAllowed(user.id))
      return c.json({ error: "slow_down", message: "Too many tests. Try again in a minute." }, 429);
    const tok = store.token(row);
    if (row.tokenEnc && !tok)
      return c.json({ ok: false, message: "The saved token can't be read: enter it again." });
    const got = await listServerTools(row.url, tok, deps);
    if ("error" in got) return c.json({ ok: false, message: got.error });
    const saved = await store.saveTools(user.id, id, got.tools);
    return c.json({ ok: true, server: saved ? serverView(saved) : serverView(row) });
  });

  return app;
}
