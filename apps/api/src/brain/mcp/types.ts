import type { AgentFetchDeps } from "../../net/agent-fetch";
import { secretKey } from "./secret";
import type { Lookup } from "./url";

/** What the MCP pieces are built from (docs/mcp-tools.md). */
export interface McpDeps {
  key: Buffer | null; // from MCP_SECRET_KEY; null: tokens can't be saved (or used)
  lookup?: Lookup; // tests: how a server's name resolves when its address is checked
  net?: Pick<AgentFetchDeps, "lookup" | "transport">; // tests: the test connection's network
}

export const mcpDeps = (o: Partial<McpDeps> = {}): McpDeps => ({
  key: o.key === undefined ? secretKey() : o.key,
  lookup: o.lookup,
  net: o.net,
});

/** At most this many servers are on a person's requests at a time (each lists its tools). */
export const MAX_ENABLED = 3;
/** And this many saved in all. */
export const MAX_SERVERS = 10;
