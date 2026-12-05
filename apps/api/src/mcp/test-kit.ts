import { createHash } from "node:crypto";
import { vi } from "vitest";
import { createSession } from "../auth/session";
import type { ToolDeps } from "../concierge/tools";
import type { Db } from "../db/client";
import { hires, users } from "../db/schema";
import type { HiringService } from "../hiring/service";
import { testDb } from "../test/db";
import { grantRoutes } from "./grants";
import { oauthRoutes } from "./oauth";
import { mcpRoutes } from "./routes";
import type { McpDeps } from "./tools";

export const ORIGIN = "https://app.example";
export const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export const SCOUT = "0x00000000000000000000000000000000000000a1";
export const VERIFIER = "a-long-random-pkce-verifier-that-only-the-app-knows-123456";
export const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

export async function setup(extra: Partial<McpDeps> = {}) {
  const db: Db = await testDb();
  const [user] = await db.insert(users).values({}).returning();
  if (!user) throw new Error("no user");
  const cookie = `app_session=${await createSession(db, user.id)}`;
  const hired: string[] = [];
  const tools: ToolDeps = {
    ens: { find: async () => ({ agent: SCOUT }) } as never,
    market: { search: async () => ({ agents: [], matched: false, total: 0 }) } as never,
    saveQuotes: async () => {},
    hire: vi.fn(async (u, chatId, quoteKey) => {
      hired.push(quoteKey);
      const [h] = await db
        .insert(hires)
        .values({
          chatId,
          userId: u.id,
          quoteKey,
          agentName: "Browse",
          title: "Check the price on a page",
          feeUnits: 30_000n,
          status: "held",
          undoUntil: new Date(Date.now() + 60_000),
        })
        .returning();
      return h as never;
    }),
  };
  const hiring = { cancel: vi.fn(async () => ({ title: "Check the price on a page" })) };
  const oauth = oauthRoutes(db, ORIGIN).route("/", grantRoutes(db));
  const mcp = mcpRoutes(db, ORIGIN, {
    tools,
    hiring: hiring as unknown as HiringService,
    ...extra,
  });
  return { db, user, cookie, oauth, mcp, hired, hiring };
}

/** Claude's side of connecting: register, send the user to say yes, swap the code for tokens. */
export async function connect(s: Awaited<ReturnType<typeof setup>>) {
  const reg = await s.oauth.request("/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [CALLBACK] }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const auth = await s.oauth.request(
    `/oauth/authorize?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent(CALLBACK)}&code_challenge=${CHALLENGE}&code_challenge_method=S256&state=xyz&scope=agentnet`,
  );
  const consent = new URL(auth.headers.get("location") ?? "");
  const req = consent.searchParams.get("req") ?? "";
  const shown = (await (
    await s.oauth.request(`/oauth/requests/${req}`, { headers: { Cookie: s.cookie } })
  ).json()) as Record<string, unknown>;
  const answer = (await (
    await s.oauth.request(`/oauth/requests/${req}/answer`, {
      method: "POST",
      headers: { Cookie: s.cookie, "content-type": "application/json" },
      body: JSON.stringify({ allow: true }),
    })
  ).json()) as { redirect: string };
  const back = new URL(answer.redirect);
  const token = (code: string, verifier = VERIFIER) =>
    s.oauth.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id,
        redirect_uri: CALLBACK,
      }).toString(),
    });
  return { client_id, consent, shown, back, token };
}

export const rpc = (
  mcp: Awaited<ReturnType<typeof setup>>["mcp"],
  token: string | null,
  body: unknown,
) =>
  mcp.request("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
export const call = async (
  mcp: Parameters<typeof rpc>[0],
  token: string,
  name: string,
  args = {},
) => {
  const r = (await (
    await rpc(mcp, token, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name, arguments: args },
    })
  ).json()) as { result: { content: { text: string }[]; isError?: boolean } };
  return r.result;
};

export const token = async (s: Awaited<ReturnType<typeof setup>>) => {
  const c = await connect(s);
  const t = (await (await c.token(c.back.searchParams.get("code") ?? "")).json()) as {
    access_token: string;
  };
  return t.access_token;
};
