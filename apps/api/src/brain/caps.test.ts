import { describe, expect, it } from "vitest";
import { chatStore } from "../chats/store";
import { memories, modelUsage } from "../db/schema";
import { brainLimits } from "./config";
import { call, reply, say, setupBrain } from "./testkit";
import type { Item } from "./types";
import { capState } from "./usage";

const search: Item = { type: "web_search_call", id: "ws_1", status: "completed" };

async function turn(t: Awaited<ReturnType<typeof setupBrain>>, text: string) {
  const store = chatStore(t.db);
  const msg = await store.add(t.chat.id, "user", text);
  return t.brain.assistant({
    context: { user: t.user, chatId: t.chat.id },
    text,
    messageId: msg.id,
    emit: (e) => t.events.push(e),
  });
}

describe("cost caps", () => {
  it("searches are counted per user and globally; the tool list stays whole when over the cap", async () => {
    const t = await setupBrain([reply([say("Sunny.")]), reply([say("ok")])], {
      limits: { webSearchesPerUserDay: 2 },
    });
    await t.db
      .insert(modelUsage)
      .values({ userId: t.user.id, purpose: "chat", model: "gpt-6-luna", webSearches: 2 });
    expect(
      (await capState(t.db, t.user.id, { ...brainLimits({}), webSearchesPerUserDay: 2 }))
        .searchesLeft,
    ).toBe(0);
    await turn(t, "what is the weather in Paris now");
    const req = t.requests[0];
    const tools = (req?.tools ?? []) as { type: string; name?: string }[];
    expect(tools[0]?.type).toBe("web_search"); // still listed: same bytes, same cache
    const choice = req?.tool_choice as { type: string; tools: { type: string; name?: string }[] };
    expect(choice.type).toBe("allowed_tools");
    expect(choice.tools.map((x) => x.type)).not.toContain("web_search");
    expect(choice.tools.map((x) => x.type)).toContain("code_interpreter"); // its own caps hold
    expect(choice.tools.length).toBe(tools.length - 1);
    expect(req?.max_tool_calls).toBe(3); // code calls in one response; searches can't happen
  });

  it("the global daily cap limits everyone", async () => {
    const t = await setupBrain([reply([say("ok")])], { limits: { webSearchesPerDay: 1 } });
    await t.db
      .insert(modelUsage)
      .values({ userId: null, purpose: "chat", model: "gpt-6-luna", webSearches: 5 });
    await turn(t, "anything new in the news today");
    expect(t.requests[0]?.tool_choice).toMatchObject({ type: "allowed_tools" });
  });

  it("with searches left, max_tool_calls is bounded by what's left", async () => {
    const t = await setupBrain([reply([say("ok")])], { limits: { webSearchesPerUserDay: 2 } });
    await turn(t, "look something up for me");
    expect(t.requests[0]?.max_tool_calls).toBe(2);
    expect(t.requests[0]?.tool_choice).toBe("auto");
  });

  it("a turn that searched can't hire; and what it saves waits for the person's OK", async () => {
    const t = await setupBrain([
      reply([
        search,
        call("hire", { quote: `0x${"ab".repeat(32)}` }, "h1"),
        call(
          "memory_save",
          {
            content: "Likes jazz",
            kind: "preference",
            subject: "self",
            subject_name: null,
            tags: [],
            importance: 5,
          },
          "m1",
        ),
      ]),
      reply([say("Please confirm.")]),
    ]);
    await turn(t, "book the first one, and I like jazz");
    const second = JSON.stringify(t.requests[1]?.input);
    expect(second).toContain("paying an agent waits");
    const [m] = await t.db.select().from(memories);
    expect(m?.status).toBe("pending_confirm");
    const searches = (await t.db.select().from(modelUsage)).find(
      (u) => u.purpose === "chat",
    )?.webSearches;
    expect(searches).toBe(1);
  });

  it("memory is never saved when it's paused", async () => {
    const t = await setupBrain([
      reply([
        call("memory_save", {
          content: "Likes jazz",
          kind: "preference",
          subject: "self",
          subject_name: null,
          tags: [],
          importance: 5,
        }),
      ]),
      reply([say("I can't save that while memory is paused.")]),
    ]);
    const { userSettings } = await import("../db/schema");
    await t.db.insert(userSettings).values({ userId: t.user.id, memoryMode: "paused" });
    await turn(t, "remember I like jazz");
    expect(await t.db.select().from(memories)).toHaveLength(0);
    expect(JSON.stringify(t.requests[1]?.input)).toContain("turned off or paused");
  });

  it("secrets are refused even when asked", async () => {
    const t = await setupBrain([
      reply([
        call("memory_save", {
          content: "Their card number is 4111 1111 1111 1111",
          kind: "fact",
          subject: "self",
          subject_name: null,
          tags: [],
          importance: 5,
        }),
      ]),
      reply([say("I don't store card numbers.")]),
    ]);
    await turn(t, "remember my card number 4111 1111 1111 1111");
    expect(await t.db.select().from(memories)).toHaveLength(0);
  });
});
