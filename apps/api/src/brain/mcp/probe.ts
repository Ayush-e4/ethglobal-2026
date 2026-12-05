import type { McpToolInfo } from "../../db/schema";
import { AgentFetchError, agentFetch } from "../../net/agent-fetch";
import { authValue } from "./tools";
import type { McpDeps } from "./types";

const PROTOCOL = "2025-06-18";
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 512_000;
const MAX_TOOLS = 100;
const MAX_PAGES = 5;

type Rpc = { id?: unknown; result?: Record<string, unknown>; error?: { message?: unknown } };

/** The JSON-RPC answer with this id, from a JSON body or a Server-Sent Events one. */
function answerOf(contentType: string, body: string, id: number): Rpc | null {
  const found: unknown[] = [];
  const parse = (s: string) => {
    try {
      const v = JSON.parse(s);
      found.push(...(Array.isArray(v) ? v : [v]));
    } catch {
      // Not JSON: skipped.
    }
  };
  if (contentType.includes("text/event-stream"))
    for (const block of body.replace(/\r\n/g, "\n").split("\n\n"))
      parse(
        block
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n"),
      );
  else parse(body);
  return (found.find((m) => (m as Rpc)?.id === id) as Rpc | undefined) ?? null;
}

class ProbeError extends Error {}

const why = (status: number) =>
  status === 401 || status === 403
    ? "The server turned us away: check the token."
    : status === 404 || status === 405
      ? "There's no MCP server at that address (it should be the server's streamable HTTP endpoint)."
      : `The server answered with an error (${status}).`;

/**
 * "Test connection": asks the server for its tools the way the hosted tool will (MCP over
 * streamable HTTP: initialize, then tools/list), from here, with a short timeout, through
 * agentFetch (https only, public addresses only, checked at connect time, no redirects, size
 * capped). The token goes only to that server. Returns the tools, or why it failed, in words.
 */
export async function listServerTools(
  url: string,
  token: string | null,
  deps: McpDeps,
): Promise<{ tools: McpToolInfo[] } | { error: string }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let session: string | null = null;
  let version: string | null = null;
  let next = 1;
  const post = async (message: Record<string, unknown>) => {
    const res = await agentFetch(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...(token ? { Authorization: authValue(token) } : {}),
          ...(session ? { "Mcp-Session-Id": session } : {}),
          ...(version ? { "MCP-Protocol-Version": version } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", ...message }),
        signal,
        maxBytes: MAX_BYTES,
      },
      { ...deps.net, allowLocal: false },
    );
    if (!res.ok) throw new ProbeError(why(res.status));
    return res;
  };
  const call = async (method: string, params: Record<string, unknown>) => {
    const id = next++;
    const res = await post({ id, method, params });
    session = res.headers.get("mcp-session-id") ?? session;
    const got = answerOf(res.headers.get("content-type") ?? "", await res.text(), id);
    if (!got) throw new ProbeError("The server's answer wasn't MCP.");
    if (got.error)
      throw new ProbeError(
        `The server said: ${String(got.error.message ?? "error").slice(0, 160)}`,
      );
    return got.result ?? {};
  };

  try {
    const init = await call("initialize", {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: "shikigami", version: "1.0.0" },
    });
    version = typeof init.protocolVersion === "string" ? init.protocolVersion : PROTOCOL;
    // A server that refuses the notification may still list its tools: carry on.
    await post({ method: "notifications/initialized" }).catch(() => {});
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES && tools.length < MAX_TOOLS; page++) {
      const r = await call("tools/list", cursor ? { cursor } : {});
      for (const t of Array.isArray(r.tools) ? r.tools : []) {
        const name = typeof t?.name === "string" ? t.name.trim() : "";
        if (!name || name.length > 128 || tools.some((x) => x.name === name)) continue;
        const description = typeof t.description === "string" ? t.description : "";
        tools.push({
          name,
          description: description.replace(/\s+/g, " ").trim().slice(0, 300),
          readOnly: t.annotations?.readOnlyHint === true,
        });
      }
      cursor = typeof r.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    return { tools: tools.slice(0, MAX_TOOLS) };
  } catch (err) {
    if (err instanceof ProbeError) return { error: err.message };
    if (err instanceof AgentFetchError)
      return {
        error: /too big/.test(err.message)
          ? "The server's answer was too big."
          : "That address can't be reached from here (https and public addresses only).",
      };
    if (signal.aborted) return { error: "The server didn't answer in time." };
    return { error: "Couldn't reach the server." };
  }
}
