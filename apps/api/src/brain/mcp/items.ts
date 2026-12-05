import type { McpApprovalCard } from "@app/shared";
import { MCP_LABEL } from "@app/shared";
import type { Item } from "../types";

/**
 * The Responses API's MCP items, as the turn sees them: `mcp_list_tools` (a server's tools, listed
 * once and replayed after, so it isn't listed again every turn), `mcp_call` (a tool ran, with its
 * output: third-party data), `mcp_approval_request` (the model wants to run a tool that needs the
 * person's OK) and `mcp_approval_response` (their answer, sent on the next turn).
 */

const ARGS_MAX = 600;

/** The model's arguments, compact and clipped, for the card. */
export function argsPreview(raw: unknown): string {
  let s = typeof raw === "string" ? raw : JSON.stringify(raw ?? {});
  try {
    s = JSON.stringify(JSON.parse(s));
  } catch {
    // Not JSON: shown as it came.
  }
  s = s.replace(/\s+/g, " ").trim();
  return s.length > ARGS_MAX ? `${s.slice(0, ARGS_MAX - 1)}…` : s;
}

/** One card per approval request in a response, in order. */
export function approvalCards(output: Item[]): McpApprovalCard[] {
  return output.flatMap((i): McpApprovalCard[] => {
    if (i.type !== "mcp_approval_request") return [];
    const id = String(i.id ?? "");
    const server = String(i.server_label ?? "");
    const tool = String(i.name ?? "").slice(0, 128);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || !MCP_LABEL.test(server) || !tool) return [];
    return [
      { type: "mcp_approval", requestId: id, server, tool, arguments: argsPreview(i.arguments) },
    ];
  });
}

/** The tools that ran on the person's servers in a response (each one counts against the caps). */
export const mcpCalls = (output: Item[]) =>
  output
    .filter((i) => i.type === "mcp_call")
    .map((i) => ({ server: String(i.server_label ?? ""), tool: String(i.name ?? "") }));

/**
 * The response read what a connected server's tool returned. Like the web: untrusted, and nothing
 * may be paid for in that reply. (Its tool list is the server's words too, but it is listed in
 * every new chat's first turn and replayed in all the later ones, so blocking only that turn
 * would protect nothing and stop every first-turn lookup; the instructions cover it.)
 */
export const readMcp = (output: Item[]) => output.some((i) => i.type === "mcp_call");

const DECLINED = "The person didn't answer this request before moving on; treat it as declined.";

/**
 * An approval request nobody answered (the person wrote something else instead) gets a decline
 * right after it in what the model is sent, so every request in the replay has its answer, the
 * way `closeDanglingCalls` answers function calls. Derived the same way every turn (never saved),
 * so the replay stays byte-identical for the prompt cache.
 */
export function settleApprovals(items: Item[]): Item[] {
  const answered = new Set(
    items
      .filter((i) => i.type === "mcp_approval_response")
      .map((i) => String(i.approval_request_id)),
  );
  return items.flatMap((i): Item[] =>
    i.type === "mcp_approval_request" && !answered.has(String(i.id))
      ? [
          i,
          {
            type: "mcp_approval_response",
            approval_request_id: i.id,
            approve: false,
            reason: DECLINED,
          },
        ]
      : [i],
  );
}

/** The person's answer, as the item the next request carries. */
export const approvalResponse = (requestId: string, approve: boolean): Item => ({
  type: "mcp_approval_response",
  approval_request_id: requestId,
  approve,
});

/** Said when a reply stops to ask, and the model wrote nothing itself. */
export function waitingNote(cards: McpApprovalCard[]): string {
  const [first] = cards;
  if (!first) return "";
  return cards.length === 1
    ? `To go on I need your OK to run ${first.tool} on ${first.server}.`
    : `To go on I need your OK to run tools on ${[...new Set(cards.map((c) => c.server))].join(", ")}.`;
}
