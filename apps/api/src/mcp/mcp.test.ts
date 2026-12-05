import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { chats, messages } from "../db/schema";
import { CALLBACK, CHALLENGE, call, connect, ORIGIN, rpc, setup } from "./test-kit";

describe("connecting Claude (OAuth)", () => {
  it("register → the user says yes → code + PKCE → tokens; codes work once", async () => {
    const s = await setup();
    const c = await connect(s);
    expect(c.consent.origin + c.consent.pathname).toBe(`${ORIGIN}/connect`);
    expect(c.shown).toMatchObject({ app: "Claude", returnsTo: "claude.ai" });
    expect(c.back.searchParams.get("state")).toBe("xyz");
    const code = c.back.searchParams.get("code") ?? "";
    expect((await c.token(code, "the-wrong-verifier-the-wrong-verifier-000000")).status).toBe(400);
    const ok = await c.token(code);
    expect(ok.status).toBe(200);
    const t = (await ok.json()) as { access_token: string; refresh_token: string };
    expect(t.access_token).toMatch(/^agn_at_/);
    expect((await c.token(code)).status).toBe(400); // used
    // Refresh rotates both tokens: the old refresh token stops working.
    const refresh = (rt: string) =>
      s.oauth.request("/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grant_type: "refresh_token", refresh_token: rt }),
      });
    expect((await refresh(t.refresh_token)).status).toBe(200);
    expect((await refresh(t.refresh_token)).status).toBe(400);
  });

  it("never sends the user to an address the app didn't register", async () => {
    const s = await setup();
    const reg = await s.oauth.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [CALLBACK] }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const r = await s.oauth.request(
      `/oauth/authorize?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent("https://evil.example/cb")}&code_challenge=${CHALLENGE}&code_challenge_method=S256`,
    );
    expect(r.status).toBe(400);
    const http = await s.oauth.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }),
    });
    expect(http.status).toBe(400);
  });
});

describe("Shikigami over MCP", () => {
  it("asks for a token, pointing at how to get one", async () => {
    const s = await setup();
    const r = await rpc(s.mcp, null, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(
      `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );
  });

  it("lists the tools, hires into the app's own chat, shows jobs, undoes; disconnecting stops it", async () => {
    const s = await setup();
    const c = await connect(s);
    const { access_token: token } = (await (
      await c.token(c.back.searchParams.get("code") ?? "")
    ).json()) as { access_token: string };

    const init = await rpc(s.mcp, token, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "t", version: "1" },
      },
    });
    expect(
      ((await init.json()) as { result: { serverInfo: { name: string } } }).result.serverInfo.name,
    ).toBe("Shikigami");
    const list = (await (
      await rpc(s.mcp, token, { jsonrpc: "2.0", id: 2, method: "tools/list" })
    ).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((t) => t.name).sort()).toEqual([
      "agent_books",
      "agent_input",
      "agent_profile",
      "ask_agent",
      "find_agents",
      "get_quotes",
      "hire",
      "job_status",
      "jobs",
      "market_activity",
      "undo",
    ]);

    expect(
      (await call(s.mcp, token, "find_agents", { need: "a flight" })).content[0]?.text,
    ).toMatch(/No agents/);
    const quote = `0x${"ab".repeat(32)}`;
    const hired = await call(s.mcp, token, "hire", { quote });
    expect(hired.content[0]?.text).toMatch(/^Hired\..*held in escrow, not paid/);
    expect(s.hired).toEqual([quote]);
    // It shows in the app's own chat, with the live card (undo, then the result).
    const [chat] = await s.db.select().from(chats).where(eq(chats.userId, s.user.id));
    expect(chat?.title).toBe("From Claude");
    const [m] = await s.db
      .select()
      .from(messages)
      .where(eq(messages.chatId, chat?.id ?? ""));
    expect(m?.cards[0]).toMatchObject({ type: "hire" });

    const list2 = JSON.parse((await call(s.mcp, token, "jobs")).content[0]?.text ?? "[]");
    expect(list2[0]).toMatchObject({ agent: "Browse", status: "held", feeUsdc: "0.03" });
    expect(list2[0].receipt).toBe(`${ORIGIN}/receipts/${list2[0].job}`);
    expect((await call(s.mcp, token, "undo", { job: list2[0].job })).content[0]?.text).toMatch(
      /^Undone/,
    );

    const grants = (await (
      await s.oauth.request("/oauth/grants", { headers: { Cookie: s.cookie } })
    ).json()) as { id: string }[];
    await s.oauth.request(`/oauth/grants/${grants[0]?.id}`, {
      method: "DELETE",
      headers: { Cookie: s.cookie },
    });
    expect((await rpc(s.mcp, token, { jsonrpc: "2.0", id: 3, method: "tools/list" })).status).toBe(
      401,
    );
  });
});
