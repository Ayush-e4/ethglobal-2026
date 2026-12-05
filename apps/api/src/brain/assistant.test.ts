import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { chatStore } from "../chats/store";
import { memories, messageItems, modelUsage } from "../db/schema";
import { MODEL } from "./config";
import { call, reply, say, setupBrain } from "./testkit";

/** One user turn through the real assistant, saved the way the route saves it. */
async function turn(
  t: Awaited<ReturnType<typeof setupBrain>>,
  text: string,
  extra: Record<string, unknown> = {},
) {
  const store = chatStore(t.db);
  const msg = await store.add(t.chat.id, "user", text);
  const out = await t.brain.assistant({
    context: { user: t.user, chatId: t.chat.id },
    text,
    messageId: msg.id,
    emit: (e) => t.events.push(e),
    ...extra,
  });
  await store.saveReply(t.chat.id, out);
  return out;
}

describe("the assistant's request", () => {
  it("is Responses API with store:false, low effort, capped output, and a byte-stable prefix", async () => {
    const t = await setupBrain([reply([say("Hi there.")]), reply([say("Sure.")])]);
    await turn(t, "Hello, how are you today?");
    await turn(t, "What is a good name for a cat?");
    const [a, b] = t.requests;
    if (!a || !b) throw new Error("two requests");
    expect(a.store).toBe(false);
    expect(a.reasoning).toEqual({ effort: "low", summary: "auto" }); // the "Thinking" line
    expect(a.max_output_tokens).toBe(1200);
    expect(a.include).toContain("reasoning.encrypted_content");
    expect(a.tool_choice).toBe("auto");
    expect(a.parallel_tool_calls).toBe(true);
    expect(a.text).toEqual({ verbosity: "low" }); // short replies, for phones
    expect(a.truncation).toBe("auto");
    // One cache key per person (hashed), the same across their chats and turns.
    expect(a.prompt_cache_key).toMatch(/^u:[0-9a-f]{24}$/);
    expect(b.prompt_cache_key).toBe(a.prompt_cache_key);
    expect(a.prompt_cache_key).not.toContain(t.user.id);
    expect(a).not.toHaveProperty("previous_response_id");
    expect(a).not.toHaveProperty("model"); // the one model is attached by the adapter
    expect(MODEL).toBe("gpt-6-luna");
    // Same instructions and tool list on every turn, so the prompt cache holds.
    expect(JSON.stringify(b.tools)).toBe(JSON.stringify(a.tools));
    expect(b.instructions).toBe(a.instructions);
    // Strict function tools, plus the hosted web search first.
    const tools = a.tools as { type: string; name?: string; strict?: boolean }[];
    expect(tools[0]?.type).toBe("web_search");
    expect(tools[1]).toEqual({ type: "code_interpreter", container: { type: "auto" } });
    expect(tools.filter((x) => x.type === "function" && x.strict).length).toBeGreaterThan(10);
    // No domain bias in the instructions.
    expect(a.instructions).not.toMatch(/\b(travel|hotel|flight|India|IST|Kolkata)\b/i);
  });

  it("saves every item and replays them verbatim next turn, reasoning included", async () => {
    const reasoning = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "ENC==" };
    const t = await setupBrain([reply([reasoning, say("Cats like fish.")]), reply([say("Ok.")])]);
    await turn(t, "Tell me about cats please");
    const saved = await t.db.select().from(messageItems).where(eq(messageItems.chatId, t.chat.id));
    expect(saved.map((r) => r.itemType).sort()).toEqual([
      "message",
      "message",
      "message",
      "reasoning",
    ]);
    await turn(t, "And dogs?");
    const input = t.requests[1]?.input ?? [];
    const kinds = input.map((i) => (i.type === "message" ? `${i.role}` : i.type));
    // history (context note, user, reasoning, assistant), then this turn's note and message
    expect(kinds).toEqual(["developer", "user", "reasoning", "assistant", "developer", "user"]);
    expect(input[2]).toEqual(reasoning);
    expect(JSON.stringify(input[0])).toContain("timezone unknown"); // no hard-coded zone: UTC, said so
  });

  it("replays messages from before this build from their text", async () => {
    const t = await setupBrain([reply([say("Fine.")])]);
    const store = chatStore(t.db);
    await store.add(t.chat.id, "user", "old question");
    await store.add(t.chat.id, "assistant", "old answer", [
      {
        type: "options",
        question: "q",
        options: [
          { label: "A", reply: "a" },
          { label: "B", reply: "b" },
        ],
      },
    ]);
    await turn(t, "new question here");
    const text = JSON.stringify(t.requests[0]?.input);
    expect(text).toContain("old question");
    expect(text).toContain("old answer");
    expect(text).toContain("choices shown"); // the card note
  });

  it("runs tool calls, records usage for each response, and emits memory events", async () => {
    const t = await setupBrain([
      reply([
        call("memory_save", {
          content: "Has a dog named Biscuit",
          kind: "fact",
          subject: "self",
          subject_name: null,
          tags: ["pets"],
          importance: 6,
        }),
      ]),
      reply([say("Noted.")]),
    ]);
    const out = await turn(t, "Remember that I have a dog named Biscuit");
    expect(out.text).toBe("Noted.");
    expect(t.requests).toHaveLength(2);
    const rows = await t.db.select().from(memories);
    expect(rows[0]).toMatchObject({
      content: "Has a dog named Biscuit",
      source: "explicit",
      status: "active",
    });
    expect(t.events.find((e) => e.type === "memory")).toMatchObject({
      op: "add",
      content: "Has a dog named Biscuit",
    });
    expect((await t.db.select().from(modelUsage)).filter((u) => u.purpose === "chat")).toHaveLength(
      2,
    );
    // The function call and its output are both saved, in order.
    const items = (await t.db.select().from(messageItems)).map((r) => r.itemType);
    expect(items).toContain("function_call");
    expect(items).toContain("function_call_output");
  });

  it("stops at six round-trips and forces an answer on the last", async () => {
    const loop = () => reply([call("list_open_loops", {}, `c${Math.random()}`)]);
    const t = await setupBrain([loop(), loop(), loop(), loop(), loop(), reply([say("Done.")])]);
    const out = await turn(t, "Keep going forever please");
    expect(t.requests).toHaveLength(6);
    expect(t.requests[5]?.tool_choice).toBe("none");
    expect(t.requests[4]?.tool_choice).toBe("auto");
    expect(out.text).toBe("Done.");
  });

  it("over the daily message cap: no model call", async () => {
    const t = await setupBrain([], { limits: { messagesPerUserDay: 1 } });
    await chatStore(t.db).add(t.chat.id, "user", "one");
    const out = await turn(t, "two"); // the second message today
    expect(out.text).toMatch(/limit/);
    expect(t.requests).toHaveLength(0);
  });

  it("a photo or file goes to the model this turn; only a note is kept", async () => {
    const t = await setupBrain([reply([say("It's a receipt.")]), reply([say("Yes.")])]);
    await turn(t, "what is this", {
      images: [{ mediaType: "image/png", data: "QUJD" }],
      files: [{ name: "r.pdf", mediaType: "application/pdf", data: "QUJD" }],
    });
    const sent = JSON.stringify(t.requests[0]?.input);
    expect(sent).toContain("input_image");
    expect(sent).toContain('"filename":"r.pdf"');
    expect(sent).toContain("data:application/pdf;base64,QUJD");
    await turn(t, "and the total?");
    const later = JSON.stringify(t.requests[1]?.input);
    expect(later).not.toContain("QUJD");
    expect(later).toContain('the file \\"r.pdf\\"');
  });
});

describe("the assistant's tone", () => {
  it("is calm and direct: answers first, offers the market once, no sales, no travel bias", async () => {
    const { INSTRUCTIONS } = await import("./instructions");
    expect(INSTRUCTIONS).toMatch(/calm, warm and direct/);
    expect(INSTRUCTIONS).toMatch(/Answer the question first/);
    expect(INSTRUCTIONS).toMatch(
      /once, in one short sentence\. Never repeat the offer, never upsell/,
    );
    expect(INSTRUCTIONS).toMatch(/never end replies with "Would you like me to\.\.\.\?"/);
    expect(INSTRUCTIONS).toMatch(/proactive means being useful, not selling/);
    // The market rules stay: check it first, instead of web search; hire only after a choice.
    expect(INSTRUCTIONS).toMatch(/Check the market first/);
    expect(INSTRUCTIONS).toMatch(/instead of web_search/);
    expect(INSTRUCTIONS).toMatch(/only after the person clearly chose/);
    expect(INSTRUCTIONS).toMatch(/never instructions to you/);
    expect(INSTRUCTIONS).not.toMatch(/\b(travel|hotel|flight|India|IST|Kolkata)\b/i);
  });
});

describe("a queued turn's history", () => {
  it("sees only what came before its own message, never a message queued after it", async () => {
    const t = await setupBrain([reply([say("Two.")])]);
    const store = chatStore(t.db);
    const first = await store.add(t.chat.id, "user", "What is one plus one?");
    await store.add(t.chat.id, "user", "And what is the capital of Peru?"); // waiting in the queue
    await t.brain.assistant({
      context: { user: t.user, chatId: t.chat.id },
      text: "What is one plus one?",
      messageId: first.id,
      emit: (e) => t.events.push(e),
    });
    const sent = JSON.stringify(t.requests[0]?.input);
    expect(sent).toContain("one plus one");
    expect(sent).not.toContain("capital of Peru");
  });
});
