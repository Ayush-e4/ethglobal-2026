import type { ToolDeps } from "../concierge/tool-types";
import type { Db } from "../db/client";
import { lunaAssistant } from "./assistant";
import { type BrainLimits, brainLimits } from "./config";
import type { BrainDeps } from "./deps";
import { fireFollowup, type Notify } from "./loops/followups";
import { loopStore } from "./loops/store";
import { checkWatch } from "./loops/watch";
import { mcpStore } from "./mcp/store";
import { type McpDeps, mcpDeps } from "./mcp/types";
import { extractMemories } from "./memory/extract";
import { memoryStore } from "./memory/store";
import { summarizeChat } from "./memory/summarize";
import type { JobQueue } from "./queue";
import { runService } from "./runs/service";
import { runTask } from "./runs/worker";
import type { Luna } from "./types";

export interface BrainOptions {
  db: Db;
  luna: Luna;
  queue: JobQueue;
  market: ToolDeps;
  notify?: Notify; // tells the person outside the app (Telegram)
  limits?: BrainLimits;
  mcp?: Partial<McpDeps>; // the person's own MCP servers: MCP_SECRET_KEY by default
  log?: (line: string) => void;
  now?: () => Date;
}

/** Builds the brain: the assistant, its stores, and the background workers (`startWorkers`). */
export function createBrain(o: BrainOptions) {
  const { db, luna, queue } = o;
  const now = o.now ?? (() => new Date());
  const log = o.log ?? ((l: string) => console.log(l));
  const limits = o.limits ?? brainLimits();
  const memories = memoryStore(db, luna);
  const loops = loopStore(db, queue, now);
  const runs = runService(db, queue);
  const mcpConfig = mcpDeps(o.mcp);
  const mcp = mcpStore(db, mcpConfig);
  const deps: BrainDeps = {
    db,
    luna,
    limits,
    market: o.market,
    queue,
    memories,
    loops,
    runs,
    mcp,
    log,
    now,
  };
  const f = { db, luna, queue, notify: o.notify, now };

  /** One handler per queue; a failing job is retried by the queue, never crashes the API. */
  async function startWorkers() {
    await queue.work(
      "memory.extract",
      async (j) => void (await extractMemories({ db, luna, memories }, String(j.chatId))),
    );
    await queue.work("chat.summarize", async (j) => {
      const chatId = String(j.chatId);
      const r = await summarizeChat({ db, luna }, chatId, now());
      if (r.again)
        await queue.send(
          "chat.summarize",
          { chatId },
          { delaySeconds: r.again, key: `${chatId}:${r.again}` },
        );
    });
    await queue.work(
      "agent.run",
      async (j) => void (await runTask({ ...f, limits }, String(j.runId))),
    );
    await queue.work(
      "followup.fire",
      async (j) => void (await fireFollowup(f, String(j.followupId))),
    );
    await queue.work("watch.check", async (j) => void (await checkWatch(f, String(j.loopId))));
  }

  return {
    assistant: lunaAssistant(deps),
    memories,
    loops,
    runs,
    mcp: { store: mcp, deps: mcpConfig },
    deps,
    startWorkers,
  };
}

export type Brain = ReturnType<typeof createBrain>;
