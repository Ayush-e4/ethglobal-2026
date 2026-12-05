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
import { type StandingLimits, standingLimits } from "./standing/config";
import { runStandingTick } from "./standing/notify";
import { standingStore } from "./standing/store";
import { sweepStanding } from "./standing/sweep";
import type { Luna } from "./types";

export interface BrainOptions {
  db: Db;
  luna: Luna;
  queue: JobQueue;
  market: ToolDeps;
  notify?: Notify; // tells the person outside the app (Telegram)
  limits?: BrainLimits;
  mcp?: Partial<McpDeps>; // the person's own MCP servers: MCP_SECRET_KEY by default
  standing?: StandingLimits; // standing orders' caps: STANDING_* env by default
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
  const standingCaps = o.standing ?? standingLimits();
  const standing = {
    deps: { db, queue, market: o.market, limits: standingCaps, notify: o.notify, now },
    store: standingStore(db, queue, standingCaps, now),
  };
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
    standing,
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
    await queue.work(
      "standing.tick",
      async (j) => void (await runStandingTick(standing.deps, String(j.orderId), String(j.at))),
    );
    // A tick whose job was lost (a restart between claiming and queueing) is queued again.
    const sweep = () => void sweepStanding(standing.deps).catch((e) => log(`standing: ${e}`));
    sweep();
    setInterval(sweep, 5 * 60_000).unref();
  }

  return {
    assistant: lunaAssistant(deps),
    memories,
    loops,
    runs,
    mcp: { store: mcp, deps: mcpConfig },
    standing,
    deps,
    startWorkers,
  };
}

export type Brain = ReturnType<typeof createBrain>;
