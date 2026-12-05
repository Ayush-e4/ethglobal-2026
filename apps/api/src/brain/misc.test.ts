import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { chatStore } from "../chats/store";
import { chatSummaries, messages } from "../db/schema";
import { brainLimits } from "./config";
import { searchSummaries } from "./memory/search";
import { summarizeChat } from "./memory/summarize";
import { memoryQueue } from "./queue";
import { asJson, fakeEmbedding, setupBrain } from "./testkit";
import { FUNCTION_TOOLS } from "./tool-defs";

describe("config", () => {
  it("defaults to the spec's caps and reads env", () => {
    expect(brainLimits({})).toMatchObject({
      webSearchesPerUserDay: 8,
      webSearchesPerDay: 150,
      messagesPerUserDay: 60,
      maxOutputTokens: 1200,
      maxRounds: 6,
    });
    expect(
      brainLimits({ BRAIN_WEB_SEARCHES_PER_USER_DAY: "3", BRAIN_MAX_ROUNDS: "2" }),
    ).toMatchObject({ webSearchesPerUserDay: 3, maxRounds: 2 });
    expect(brainLimits({ BRAIN_MAX_ROUNDS: "nope" }).maxRounds).toBe(6);
  });
});

describe("tools", () => {
  it("every strict tool lists all its properties as required and forbids extras", () => {
    for (const t of FUNCTION_TOOLS.filter((x) => x.strict)) {
      const p = t.parameters as {
        properties: object;
        required: string[];
        additionalProperties: boolean;
      };
      expect(p.additionalProperties).toBe(false);
      expect(p.required.sort()).toEqual(Object.keys(p.properties).sort());
    }
    const names = FUNCTION_TOOLS.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "memory_save",
        "create_reminder",
        "start_task",
        "find_agents",
        "hire",
        "ask_agent",
      ]),
    );
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("queue", () => {
  it("keeps one waiting job per key, so a burst of messages is one extraction", async () => {
    const q = memoryQueue();
    const seen: unknown[] = [];
    await q.queue.work("memory.extract", async (d) => void seen.push(d));
    await q.queue.send("memory.extract", { chatId: "a" }, { key: "a", delaySeconds: 180 });
    await q.queue.send("memory.extract", { chatId: "a" }, { key: "a", delaySeconds: 180 });
    await q.queue.send("memory.extract", { chatId: "b" }, { key: "b" });
    await q.drain();
    expect(seen).toHaveLength(2);
  });

  it("a finished turn schedules extraction in 3 minutes and a summary in 30", async () => {
    const t = await setupBrain();
    await chatStore(t.db).add(t.chat.id, "user", "hello there");
    t.steps.push({
      output: [
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "hi", annotations: [] }],
        },
      ],
      status: "completed",
    });
    await t.brain.assistant({
      context: { user: t.user, chatId: t.chat.id },
      text: "hello there",
      emit: () => {},
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(t.jobs.map((j) => [j.name, j.o.delaySeconds])).toEqual([
      ["memory.extract", 180],
      ["chat.summarize", 1800],
    ]);
  });
});

describe("chat summaries", () => {
  it("wait for the chat to go quiet, then keep 3 to 6 bullets that can be found again", async () => {
    const t = await setupBrain([
      asJson({ bullets: ["Planned a trip to Lisbon", "Chose a May date"], topics: ["lisbon"] }),
    ]);
    const store = chatStore(t.db);
    for (const [r, x] of [
      ["user", "plan lisbon"],
      ["assistant", "ok"],
      ["user", "May"],
      ["assistant", "booked in my notes"],
    ] as const)
      await store.add(t.chat.id, r, x);
    const [latest] = await t.db.select().from(messages).where(eq(messages.chatId, t.chat.id));
    const soon = new Date((latest?.createdAt.getTime() ?? 0) + 5 * 60_000);
    expect(
      (await summarizeChat({ db: t.db, luna: t.luna }, t.chat.id, soon)).again,
    ).toBeGreaterThan(0);
    const later = new Date(Date.now() + 40 * 60_000);
    expect(await summarizeChat({ db: t.db, luna: t.luna }, t.chat.id, later)).toEqual({
      saved: true,
    });
    expect((await t.db.select().from(chatSummaries))[0]?.summary).toContain("Lisbon");
    const found = await searchSummaries(
      t.db,
      t.user.id,
      "lisbon trip",
      fakeEmbedding("lisbon trip"),
    );
    expect(found[0]?.summary).toContain("Lisbon");
  });
});
