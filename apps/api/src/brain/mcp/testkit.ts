import { createApp } from "../../app";
import { createSession, SESSION_COOKIE } from "../../auth/session";
import { setupBrain } from "../testkit";
import { secretKey } from "./secret";

export const ORIGIN = "http://localhost:3000";
export const KEY = secretKey("test-mcp-secret-key-that-is-long-enough") as Buffer;

/** What a fake MCP server saw: each JSON-RPC message, with the headers it came with. */
export interface Seen {
  method: string;
  auth: string | null;
  session: string | null;
}

/**
 * A fake remote MCP server behind agentFetch's transport: initialize answers as JSON with a
 * session id, tools/list as Server-Sent Events, over two pages. `status` makes every call fail.
 */
export function fakeMcpServer(o: { status?: number } = {}) {
  const seen: Seen[] = [];
  const transport = async (_url: URL, init: RequestInit) => {
    const h = new Headers(init.headers);
    const msg = JSON.parse(String(init.body)) as { id?: number; method: string; params?: never };
    seen.push({
      method: msg.method,
      auth: h.get("authorization"),
      session: h.get("mcp-session-id"),
    });
    const headers = new Headers({ "content-type": "application/json" });
    const out = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    if (o.status) return { status: o.status, headers, body: new Uint8Array() };
    if (msg.method === "initialize") {
      headers.set("mcp-session-id", "sess-1");
      const result = { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "f" } };
      return { status: 200, headers, body: out({ jsonrpc: "2.0", id: msg.id, result }) };
    }
    if (msg.method === "notifications/initialized")
      return { status: 202, headers, body: new Uint8Array() };
    const cursor = (msg.params as { cursor?: string } | undefined)?.cursor;
    const result = cursor
      ? { tools: [{ name: "write_page", description: "Writes a page", inputSchema: {} }] }
      : {
          tools: [
            {
              name: "search",
              description: "Searches   the wiki",
              inputSchema: {},
              annotations: { readOnlyHint: true },
            },
          ],
          nextCursor: "p2",
        };
    headers.set("content-type", "text/event-stream");
    const sse = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n\n`;
    return { status: 200, headers, body: new TextEncoder().encode(sse) };
  };
  return { seen, transport };
}

/** The app over a test brain, signed in as its user, with MCP set up (key and a fake network). */
export async function setupMcp(
  steps: Parameters<typeof setupBrain>[0] = [],
  o: {
    key?: Buffer | null;
    status?: number;
    limits?: NonNullable<Parameters<typeof setupBrain>[1]>["limits"];
  } = {},
) {
  const server = fakeMcpServer({ status: o.status });
  const lookup = async (host: string) =>
    host.startsWith("private.") ? ["10.0.0.7"] : ["93.184.216.34"];
  const t = await setupBrain(steps, {
    mcp: {
      key: o.key === undefined ? KEY : o.key,
      lookup,
      net: { lookup, transport: server.transport },
    },
    limits: o.limits,
  });
  const app = createApp({
    appOrigin: ORIGIN,
    db: t.db,
    auth: {
      site: { rpID: "localhost", origin: ORIGIN, name: "S" },
      adminUsers: new Set(),
      secureCookies: false,
    },
    concierge: t.brain.assistant,
    brain: { ...t.brain, pollMs: 20 },
  });
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, t.user.id)}`;
  const req = (path: string, init: RequestInit & { as?: string; json?: unknown } = {}) =>
    app.request(path, {
      ...init,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
      headers: {
        "Content-Type": "application/json",
        ...(init.as === "none" ? {} : { Cookie: init.as ?? cookie }),
      },
    });
  return { t, app, req, server };
}
