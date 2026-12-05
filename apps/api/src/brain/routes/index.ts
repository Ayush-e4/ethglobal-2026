import { Hono } from "hono";
import type { Db } from "../../db/client";
import type { LoopStore } from "../loops/store";
import { mcpRoutes } from "../mcp/routes";
import type { McpStore } from "../mcp/store";
import type { McpDeps } from "../mcp/types";
import type { MemoryStore } from "../memory/store";
import type { RunService } from "../runs/service";
import type { Luna } from "../types";
import { codeFileRoutes } from "./files";
import { loopRoutes } from "./loops";
import { memoryRoutes } from "./memories";
import { type RunBus, runRoutes } from "./runs";
import { settingsRoutes } from "./settings";

/** All the brain's web routes (memories, settings, loops, runs, files made by code, MCP servers). */
export function brainRoutes(
  db: Db,
  b: {
    memories: MemoryStore;
    loops: LoopStore;
    runs: RunService;
    bus?: RunBus;
    pollMs?: number;
    deps?: { luna: Pick<Luna, "containerFile"> }; // fetches files the code interpreter made
    mcp?: { store: McpStore; deps: McpDeps }; // the person's own MCP servers
  },
) {
  const app = new Hono();
  app.route("/", memoryRoutes(db, b.memories));
  app.route("/", settingsRoutes(db));
  app.route("/", loopRoutes(db, b.loops));
  app.route("/", runRoutes(db, b.runs, b.bus, b.pollMs));
  app.route("/", codeFileRoutes(db, b.deps?.luna));
  if (b.mcp) app.route("/", mcpRoutes(db, b.mcp.store, b.mcp.deps));
  return app;
}
