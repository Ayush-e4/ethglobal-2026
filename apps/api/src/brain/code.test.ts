import { CardSchema } from "@app/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createSession, SESSION_COOKIE } from "../auth/session";
import { chatStore } from "../chats/store";
import { modelUsage, users } from "../db/schema";
import { withoutAutoCopies } from "./loop/code";
import { reply, say, setupBrain } from "./testkit";
import type { Item } from "./types";

type T = Awaited<ReturnType<typeof setupBrain>>;

async function turn(t: T, text: string) {
  const store = chatStore(t.db);
  const msg = await store.add(t.chat.id, "user", text);
  const out = await t.brain.assistant({
    context: { user: t.user, chatId: t.chat.id },
    text,
    messageId: msg.id,
    emit: (e) => t.events.push(e),
  });
  await store.saveReply(t.chat.id, out);
  return out;
}

const ran = (container: string): Item => ({
  type: "code_interpreter_call",
  id: `ci_${container}`,
  code: "print(6 * 7)",
  container_id: container,
  outputs: null,
  status: "completed",
});
const withFile = (text: string, container: string, file: string, filename: string): Item => ({
  type: "message",
  role: "assistant",
  content: [
    {
      type: "output_text",
      text,
      annotations: [
        {
          type: "container_file_citation",
          container_id: container,
          file_id: file,
          filename,
          start_index: 0,
          end_index: 1,
        },
      ],
    },
  ],
});
const codeRows = (t: T) => t.db.select().from(modelUsage).where(eq(modelUsage.purpose, "code"));
type Choice = { type: string; tools: { type: string }[] };

describe("code interpreter", () => {
  it("bills each new container once ($0.03), shows 'Running code', and a replayed one is free", async () => {
    const t = await setupBrain([
      reply([ran("cntr_a"), say("It's 42.")]),
      reply([ran("cntr_a"), say("Still 42.")]), // the same container, reused next turn
      reply([ran("cntr_b"), say("A new one.")]),
    ]);
    await turn(t, "what is six times seven, exactly");
    expect(t.events).toContainEqual({ type: "status", label: "Running code" });
    let rows = await codeRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: t.user.id,
      model: "code_interpreter",
      costUsd: "0.030000",
    });
    await turn(t, "check it again please");
    expect(await codeRows(t)).toHaveLength(1);
    await turn(t, "and one more time");
    rows = await codeRows(t);
    expect(rows).toHaveLength(2);
  });

  it("is capped per person and for everyone a day; the tool list itself never changes", async () => {
    const t = await setupBrain(
      [reply([ran("cntr_a"), say("Done.")]), reply([say("I can't run code again today.")])],
      { limits: { codeSessionsPerUserDay: 1 } },
    );
    await turn(t, "run a quick calculation");
    expect(t.requests[0]?.tool_choice).toBe("auto");
    await turn(t, "run another one");
    const second = t.requests[1];
    const choice = second?.tool_choice as Choice;
    expect(choice.type).toBe("allowed_tools");
    expect(choice.tools.map((x) => x.type)).not.toContain("code_interpreter");
    expect(choice.tools.map((x) => x.type)).toContain("web_search");
    expect(JSON.stringify(second?.tools)).toBe(JSON.stringify(t.requests[0]?.tools));

    const g = await setupBrain([reply([say("ok")])], { limits: { codeSessionsPerDay: 2 } });
    await g.db.insert(modelUsage).values([
      { userId: null, purpose: "code", model: "code_interpreter" },
      { userId: null, purpose: "code", model: "code_interpreter" },
    ]);
    await turn(g, "plot something for me");
    const tools = (g.requests[0]?.tool_choice as Choice | undefined)?.tools.map((x) => x.type);
    expect(tools).not.toContain("code_interpreter");
  });

  it("files it made become a card of links, served only to their owner while they last", async () => {
    const t = await setupBrain([
      reply([
        ran("cntr_a"),
        withFile("Here is the chart.", "cntr_a", "cfile_1", "/mnt/data/chart.png"),
      ]),
    ]);
    await turn(t, "chart my numbers");
    const card = t.events.find((e) => e.type === "card" && e.card.type === "files");
    if (card?.type !== "card") throw new Error("no files card");
    expect(CardSchema.parse(card.card)).toMatchObject({
      type: "files",
      files: [{ name: "chart.png", url: "/api/code-files/cntr_a/cfile_1" }],
    });

    const app = createApp({
      appOrigin: "http://localhost:3000",
      db: t.db,
      auth: {
        site: { rpID: "localhost", origin: "http://localhost:3000", name: "S" },
        adminUsers: new Set(),
        secureCookies: false,
      },
      concierge: t.brain.assistant,
      brain: t.brain,
    });
    const as = async (userId: string) => ({
      Cookie: `${SESSION_COOKIE}=${await createSession(t.db, userId)}`,
    });
    const mine = await as(t.user.id);
    t.files.set("cntr_a/cfile_1", new Uint8Array([137, 80, 78, 71]));
    const ok = await app.request("/code-files/cntr_a/cfile_1", { headers: mine });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(ok.headers.get("content-disposition")).toBe('inline; filename="chart.png"');
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));

    const [other] = await t.db.insert(users).values({ isDemo: true }).returning();
    if (!other) throw new Error("no user");
    expect(
      (await app.request("/code-files/cntr_a/cfile_1", { headers: await as(other.id) })).status,
    ).toBe(404);
    expect((await app.request("/code-files/cntr_a/cfile_2", { headers: mine })).status).toBe(404);
    expect((await app.request("/code-files/cntr_a/cfile_1")).status).toBe(401);
    t.files.clear(); // the container expired
    expect((await app.request("/code-files/cntr_a/cfile_1", { headers: mine })).status).toBe(410);
  });
});

describe("withoutAutoCopies", () => {
  const f = (containerId: string, name: string) => ({ containerId, name });
  it("drops the auto-saved copy of a plot the code also saved by name", () => {
    expect(
      withoutAutoCopies([f("c1", "cfile_69ab12.png"), f("c1", "growth.png"), f("c1", "data.csv")]),
    ).toEqual([f("c1", "growth.png"), f("c1", "data.csv")]);
  });
  it("keeps an auto copy when it is the only image, or the named one is elsewhere", () => {
    expect(withoutAutoCopies([f("c1", "cfile_69ab12.png"), f("c1", "data.csv")])).toHaveLength(2);
    expect(withoutAutoCopies([f("c1", "cfile_69ab12.png"), f("c2", "growth.png")])).toHaveLength(2);
  });
});
