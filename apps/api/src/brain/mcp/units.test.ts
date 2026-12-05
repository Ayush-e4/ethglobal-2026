import { describe, expect, it } from "vitest";
import type { McpServer } from "../../db/schema";
import { maxHostedCalls, toolChoice } from "../tool-defs";
import type { Item } from "../types";
import { approvalCards, argsPreview, settleApprovals, waitingNote } from "./items";
import { openSecret, sealSecret, secretKey } from "./secret";
import { authValue, mcpTool } from "./tools";
import { checkMcpUrl } from "./url";

const KEY = secretKey("k".repeat(40)) as Buffer;

describe("MCP secrets at rest", () => {
  it("round-trips, and only opens for the same owner, row and key", () => {
    expect(secretKey(undefined)).toBeNull();
    expect(secretKey("short")).toBeNull();
    const sealed = sealSecret(KEY, "Bearer s3cret", "u1", "r1");
    expect(sealed).toMatch(/^v1:[\w-]+:[\w-]+$/);
    expect(sealed).not.toContain("s3cret");
    expect(openSecret(KEY, sealed, "u1", "r1")).toBe("Bearer s3cret");
    expect(openSecret(KEY, sealed, "u2", "r1")).toBeNull(); // another person's row
    expect(openSecret(KEY, sealed, "u1", "r2")).toBeNull(); // another row
    expect(openSecret(secretKey("x".repeat(40)), sealed, "u1", "r1")).toBeNull(); // another key
    expect(openSecret(null, sealed, "u1", "r1")).toBeNull();
    const [v, iv, body] = sealed.split(":");
    const flipped = `${v}:${iv}:${body?.slice(0, -2)}AA`;
    expect(openSecret(KEY, flipped, "u1", "r1")).toBeNull(); // tampered with
  });
});

describe("MCP server addresses", () => {
  const publicDns = async () => ["93.184.216.34"];
  it("https and public only", async () => {
    expect(await checkMcpUrl("https://mcp.example.com/mcp", publicDns)).toEqual({
      url: "https://mcp.example.com/mcp",
    });
    const refused = [
      "http://mcp.example.com/mcp", // not https
      "https://user:pw@mcp.example.com/mcp", // credentials in the address
      "https://localhost/mcp",
      "https://printer.local/mcp",
      "https://intranet/mcp", // a bare name
      "https://127.0.0.1/mcp",
      "https://10.0.0.5/mcp",
      "https://192.168.1.2/mcp",
      "https://169.254.169.254/latest", // cloud metadata
      "https://[::1]/mcp",
      "https://[fd00::1]/mcp",
      "https://[::ffff:127.0.0.1]/mcp",
      "not a url",
    ];
    for (const u of refused) expect(await checkMcpUrl(u, publicDns), u).toHaveProperty("error");
  });

  it("a name that resolves to a private address is refused, and so is one that doesn't resolve", async () => {
    expect(await checkMcpUrl("https://evil.example.com", async () => ["10.1.2.3"])).toHaveProperty(
      "error",
    );
    expect(
      await checkMcpUrl("https://mixed.example.com", async () => ["93.184.216.34", "127.0.0.1"]),
    ).toHaveProperty("error");
    expect(await checkMcpUrl("https://nx.example.com", async () => [])).toHaveProperty("error");
    expect(
      await checkMcpUrl("https://down.example.com", async () => {
        throw new Error("ENOTFOUND");
      }),
    ).toHaveProperty("error");
  });
});

const server = (over: Partial<McpServer> = {}): McpServer => ({
  id: "00000000-0000-0000-0000-000000000001",
  userId: "u1",
  label: "wiki",
  url: "https://mcp.example.com/mcp",
  tokenEnc: null,
  enabled: true,
  allowedTools: null,
  autoTools: [],
  tools: null,
  checkedAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
});

describe("the hosted mcp tool", () => {
  it("needs approval for everything by default; tools marked 'without asking' skip it", () => {
    expect(mcpTool(server(), null)).toEqual({
      type: "mcp",
      server_label: "wiki",
      server_url: "https://mcp.example.com/mcp",
      require_approval: "always",
    });
    const t = mcpTool(
      server({ autoTools: ["search", "read"], allowedTools: ["search", "read", "write"] }),
      "abc",
    );
    expect(t).toEqual({
      type: "mcp",
      server_label: "wiki",
      server_url: "https://mcp.example.com/mcp",
      headers: { Authorization: "Bearer abc" },
      allowed_tools: ["read", "search", "write"],
      require_approval: { never: { tool_names: ["read", "search"] } },
    });
    // Every allowed tool may run without asking.
    expect(mcpTool(server({ autoTools: ["a"], allowedTools: ["a"] }), null).require_approval).toBe(
      "never",
    );
    // A tool outside the allowed list can't be "without asking".
    expect(mcpTool(server({ autoTools: ["x"], allowedTools: ["a"] }), null).require_approval).toBe(
      "always",
    );
  });

  it("the same settings give the same bytes, whatever order they were saved in", () => {
    const a = mcpTool(server({ autoTools: ["b", "a"], allowedTools: ["c", "b", "a"] }), null);
    const b = mcpTool(server({ autoTools: ["a", "b"], allowedTools: ["a", "c", "b"] }), null);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("a pasted token becomes a Bearer header unless it names its scheme", () => {
    expect(authValue("abc")).toBe("Bearer abc");
    expect(authValue(" Bearer abc ")).toBe("Bearer abc");
    expect(authValue("Basic dXNlcjpwdw==")).toBe("Basic dXNlcjpwdw==");
  });

  it("tool_choice drops the person's servers once the MCP caps are used, never the list", () => {
    const mcp = { all: ["a", "b"], usable: ["a", "b"] };
    expect(toolChoice({ searchesLeft: 1, codeLeft: 1, last: false, mcp })).toBe("auto");
    const capped = toolChoice({
      searchesLeft: 1,
      codeLeft: 1,
      last: false,
      mcp: { all: ["a", "b"], usable: [] },
    }) as { tools: { type: string }[] };
    expect(capped.tools.some((t) => t.type === "mcp")).toBe(false);
    const someCapped = toolChoice({ searchesLeft: 0, codeLeft: 1, last: false, mcp }) as {
      tools: { type: string; server_label?: string }[];
    };
    expect(someCapped.tools.filter((t) => t.type === "mcp").map((t) => t.server_label)).toEqual([
      "a",
      "b",
    ]);
    expect(maxHostedCalls(8, 5, 2)).toBe(2);
    expect(maxHostedCalls(0, 0, 4)).toBe(3);
    expect(maxHostedCalls(0, 0, 0)).toBeUndefined();
    expect(maxHostedCalls(0, 5, 0)).toBe(3);
  });
});

describe("approval items", () => {
  const ask = (id: string, server = "wiki", name = "search"): Item => ({
    type: "mcp_approval_request",
    id,
    server_label: server,
    name,
    arguments: '{ "q":  "cats" }',
  });

  it("a request nobody answered gets a decline right after it; answered ones are left alone", () => {
    const answered = { type: "mcp_approval_response", approval_request_id: "r2", approve: true };
    const items: Item[] = [ask("r1"), { type: "message", role: "user" }, ask("r2"), answered];
    const out = settleApprovals(items);
    expect(out.map((i) => i.type)).toEqual([
      "mcp_approval_request",
      "mcp_approval_response",
      "message",
      "mcp_approval_request",
      "mcp_approval_response",
    ]);
    expect(out[1]).toMatchObject({ approval_request_id: "r1", approve: false });
    expect(out[4]).toBe(answered);
    expect(JSON.stringify(settleApprovals(items))).toBe(JSON.stringify(out)); // byte-stable
  });

  it("cards carry the request, the server, the tool and a clipped preview", () => {
    const cards = approvalCards([ask("mcpr_1"), { type: "mcp_call" }, ask("bad id!")]);
    expect(cards).toEqual([
      {
        type: "mcp_approval",
        requestId: "mcpr_1",
        server: "wiki",
        tool: "search",
        arguments: '{"q":"cats"}',
      },
    ]);
    expect(argsPreview("x".repeat(2000)).length).toBe(600);
    expect(waitingNote(cards)).toBe("To go on I need your OK to run search on wiki.");
  });
});
