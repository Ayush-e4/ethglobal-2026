import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createSession, SESSION_COOKIE } from "../../auth/session";
import { mcpServers, users } from "../../db/schema";
import { setupMcp } from "./testkit";

type View = Record<string, unknown> & { id: string; hasToken: boolean; enabled: boolean };
const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;

describe("Settings → Connected tools (MCP)", () => {
  it("add, list, change and remove a server; the token is stored encrypted and never returned", async () => {
    const { t, req } = await setupMcp();
    const made = await req("/settings/mcp", {
      method: "POST",
      json: { label: "wiki", url: "https://mcp.example.com/mcp", token: "s3cret-token" },
    });
    expect(made.status).toBe(201);
    const view = await json<View>(made);
    expect(view).toMatchObject({ label: "wiki", hasToken: true, enabled: false, autoTools: [] });
    expect(JSON.stringify(view)).not.toContain("s3cret");
    expect(Object.keys(view)).not.toContain("tokenEnc");
    const [row] = await t.db.select().from(mcpServers);
    expect(row?.tokenEnc).toMatch(/^v1:/);
    expect(row?.tokenEnc).not.toContain("s3cret");

    const list = await json<{ servers: View[]; canStoreTokens: boolean }>(req("/settings/mcp"));
    expect(list.canStoreTokens).toBe(true);
    expect(list.servers).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("s3cret");

    const on = await json<View>(
      req(`/settings/mcp/${view.id}`, {
        method: "PATCH",
        json: { enabled: true, autoTools: ["search", "search"], token: null },
      }),
    );
    expect(on).toMatchObject({ enabled: true, hasToken: false, autoTools: ["search"] });
    expect(
      (await req(`/settings/mcp/${view.id}`, { method: "PATCH", json: { nope: 1 } })).status,
    ).toBe(400);
    expect((await req(`/settings/mcp/${view.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await json<{ servers: View[] }>(req("/settings/mcp"))).servers).toEqual([]);
  });

  it("refuses non-https and private addresses, bad labels and a second server with the same name", async () => {
    const { req } = await setupMcp();
    const add = (label: string, url: string) =>
      req("/settings/mcp", { method: "POST", json: { label, url } });
    for (const url of [
      "http://mcp.example.com/mcp",
      "https://127.0.0.1/mcp",
      "https://169.254.169.254/",
      "https://localhost:8443/mcp",
      "https://private.example.com/mcp", // resolves to 10.0.0.7
    ]) {
      const r = await add("ok", url);
      expect(r.status, url).toBe(400);
      expect((await r.json()) as { error: string }).toMatchObject({ error: "bad_url" });
    }
    expect((await add("Bad Label", "https://mcp.example.com")).status).toBe(400);
    expect((await add("a".repeat(33), "https://mcp.example.com")).status).toBe(400);
    expect((await add("wiki", "https://mcp.example.com")).status).toBe(201);
    expect((await add("wiki", "https://other.example.com")).status).toBe(409);
    const [first] = (await json<{ servers: View[] }>(req("/settings/mcp"))).servers;
    const moved = await req(`/settings/mcp/${first?.id}`, {
      method: "PATCH",
      json: { url: "https://10.0.0.1/mcp" },
    });
    expect(moved.status).toBe(400);
  });

  it("at most 3 on at a time; a token can't be saved without MCP_SECRET_KEY", async () => {
    const { req } = await setupMcp();
    const ids: string[] = [];
    for (const label of ["a", "b", "c", "d"]) {
      const v = await json<View>(
        req("/settings/mcp", {
          method: "POST",
          json: { label, url: `https://${label}.example.com` },
        }),
      );
      ids.push(v.id);
    }
    for (const id of ids.slice(0, 3))
      expect(
        (await req(`/settings/mcp/${id}`, { method: "PATCH", json: { enabled: true } })).status,
      ).toBe(200);
    const fourth = await req(`/settings/mcp/${ids[3]}`, {
      method: "PATCH",
      json: { enabled: true },
    });
    expect(fourth.status).toBe(409);
    expect((await fourth.json()) as { error: string }).toMatchObject({ error: "too_many_enabled" });

    const noKey = await setupMcp([], { key: null });
    const r = await noKey.req("/settings/mcp", {
      method: "POST",
      json: { label: "x", url: "https://x.example.com", token: "abc" },
    });
    expect(r.status).toBe(503);
    expect(
      (
        await noKey.req("/settings/mcp", {
          method: "POST",
          json: { label: "x", url: "https://x.example.com" },
        })
      ).status,
    ).toBe(201);
  });

  it("only the owner: signed out 401, someone else's server 404", async () => {
    const { t, req } = await setupMcp();
    const v = await json<View>(
      req("/settings/mcp", {
        method: "POST",
        json: { label: "wiki", url: "https://w.example.com" },
      }),
    );
    expect((await req("/settings/mcp", { as: "none" })).status).toBe(401);
    const [other] = await t.db.insert(users).values({ isDemo: true }).returning();
    const stranger = `${SESSION_COOKIE}=${await createSession(t.db, other?.id ?? "")}`;
    expect(
      (await json<{ servers: View[] }>(req("/settings/mcp", { as: stranger }))).servers,
    ).toEqual([]);
    for (const [method, path] of [
      ["PATCH", `/settings/mcp/${v.id}`],
      ["DELETE", `/settings/mcp/${v.id}`],
      ["POST", `/settings/mcp/${v.id}/test`],
    ] as const)
      expect((await req(path, { method, as: stranger, json: { enabled: true } })).status).toBe(404);
    const [row] = await t.db.select().from(mcpServers).where(eq(mcpServers.id, v.id));
    expect(row?.enabled).toBe(false);
  });

  it("test connection lists the server's tools (token sent only to it) and keeps them", async () => {
    const { req, server } = await setupMcp();
    const v = await json<View>(
      req("/settings/mcp", {
        method: "POST",
        json: { label: "wiki", url: "https://mcp.example.com/mcp", token: "tok" },
      }),
    );
    const r = await json<{ ok: boolean; server: View & { tools: unknown } }>(
      req(`/settings/mcp/${v.id}/test`, { method: "POST" }),
    );
    expect(r.ok).toBe(true);
    expect(r.server.tools).toEqual([
      { name: "search", description: "Searches the wiki", readOnly: true },
      { name: "write_page", description: "Writes a page", readOnly: false },
    ]);
    expect(server.seen.map((s) => s.method)).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/list",
    ]);
    expect(server.seen.every((s) => s.auth === "Bearer tok")).toBe(true);
    expect(server.seen.slice(1).every((s) => s.session === "sess-1")).toBe(true);
  });

  it("a failed test says why, in words", async () => {
    const { req } = await setupMcp([], { status: 401 });
    const v = await json<View>(
      req("/settings/mcp", {
        method: "POST",
        json: { label: "wiki", url: "https://m.example.com" },
      }),
    );
    const r = await json<{ ok: boolean; message: string }>(
      req(`/settings/mcp/${v.id}/test`, { method: "POST" }),
    );
    expect(r).toEqual({ ok: false, message: "The server turned us away: check the token." });
  });
});
