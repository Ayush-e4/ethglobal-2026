import { Hono } from "hono";
import type { Db } from "../../db/client";
import type { LoopStore } from "../loops/store";
import type { MemoryStore } from "../memory/store";
import type { RunService } from "../runs/service";
import { loopRoutes } from "./loops";
import { memoryRoutes } from "./memories";
import { type RunBus, runRoutes } from "./runs";
import { settingsRoutes } from "./settings";

/** All the brain's web routes (memories, settings, loops, runs). */
export function brainRoutes(
  db: Db,
  b: { memories: MemoryStore; loops: LoopStore; runs: RunService; bus?: RunBus; pollMs?: number },
) {
  const app = new Hono();
  app.route("/", memoryRoutes(db, b.memories));
  app.route("/", settingsRoutes(db));
  app.route("/", loopRoutes(db, b.loops));
  app.route("/", runRoutes(db, b.runs, b.bus, b.pollMs));
  return app;
}
