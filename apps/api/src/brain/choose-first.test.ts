import { describe, expect, it } from "vitest";
import { chatStore } from "../chats/store";
import { call, reply, say, setupBrain } from "./testkit";

const QUOTE = `0x${"ab".repeat(32)}`;

type T = Awaited<ReturnType<typeof setupBrain>>;
async function turn(t: T, text: string) {
  const msg = await chatStore(t.db).add(t.chat.id, "user", text);
  return t.brain.assistant({
    context: { user: t.user, chatId: t.chat.id },
    text,
    messageId: msg.id,
    emit: (e) => t.events.push(e),
  });
}

describe("the person chooses before anything is hired", () => {
  it("refuses to hire in the reply that asked for the bids", async () => {
    const hires: string[] = [];
    const t = await setupBrain(
      [
        reply([
          call("get_quotes", { skill: "browse", input: { url: "https://example.com" } }, "q1"),
        ]),
        reply([call("hire", { quote: QUOTE }, "h1")]),
        reply([say("Browse bid 0.10 test USDC. Shall I hire it?")]),
      ],
      {
        market: {
          market: { quotes: async () => ({ offers: [], problems: [] }) } as never,
          hire: (async (_u: unknown, _c: string, key: string) => {
            hires.push(key);
            throw new Error("should not be reached");
          }) as never,
        },
      },
    );
    await turn(t, "Use the Browse agent to open https://example.com");
    expect(hires).toEqual([]);
    const out = (t.requests[2]?.input ?? []).find(
      (i) => i.type === "function_call_output" && i.call_id === "h1",
    );
    expect(String(out?.output)).toMatch(/has not chosen/);
  });

  it("hires in a later reply, once they have chosen", async () => {
    const hires: string[] = [];
    const t = await setupBrain(
      [reply([call("hire", { quote: QUOTE }, "h1")]), reply([say("Hired.")])],
      {
        market: {
          hire: (async (_u: unknown, _c: string, key: string) => {
            hires.push(key);
            return { id: "hire-1", title: "Browse", feeUnits: 100000n, undoUntil: new Date() };
          }) as never,
        },
      },
    );
    await turn(t, "Hire Browse: Browse example.com (quote 0xabab)");
    expect(hires).toEqual([QUOTE]);
  });
});
