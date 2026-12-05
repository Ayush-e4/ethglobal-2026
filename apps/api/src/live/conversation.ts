import type { LiveEvent } from "@app/shared";
import { desc, eq } from "drizzle-orm";
import { messageItems, messages } from "../db/schema";
import { ASSISTANT, YOU } from "./actors";
import type { LiveSource } from "./types";

const short = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const str = (v: unknown) => (typeof v === "string" && v.trim() ? short(v, 90) : undefined);
const MAX_TOOLS = 80;
const MAX_ASKED = 30;

type Say = (args: Record<string, unknown>) => [label: string, detail?: string];
/** What each tool is called in a person's words. `null`: shown by another source (the hire, the lookup). */
const TOOLS: Record<string, Say | null> = {
  web_search: (a) => ["Searched the web", str(a.query)],
  memory_search: () => ["Looked through what it remembers about you"],
  memory_save: (a) => ["Saved something to memory", str(a.content)],
  memory_forget: () => ["Forgot something you asked it to"],
  chat_search: () => ["Looked back through your past chats"],
  create_reminder: (a) => ["Set a reminder", str(a.title)],
  create_watch: (a) => ["Set up a watch", str(a.what_to_watch)],
  list_open_loops: () => ["Checked your reminders"],
  update_open_loop: () => ["Updated a reminder"],
  start_task: (a) => ["Started a background task", str(a.title)],
  get_task: () => ["Checked on a background task"],
  cancel_task: () => ["Stopped a background task"],
  find_agents: (a) => ["Looked through the agent market", str(a.skill)],
  agent_input: () => ["Checked what the agent needs to give a price"],
  get_quotes: (a) => ["Asked agents for live, signed quotes", str(a.skill)],
  hire: null,
  ask_agent: null,
};

/** What the person asked, and what the assistant did about it: its searches, memory and market calls. */
export const conversationEvents: LiveSource = async ({ db, chatId }) => {
  const [said, items] = await Promise.all([
    db
      .select({ id: messages.id, role: messages.role, text: messages.text, at: messages.createdAt })
      .from(messages)
      .where(eq(messages.chatId, chatId))
      .orderBy(desc(messages.createdAt))
      .limit(200),
    db
      .select()
      .from(messageItems)
      .where(eq(messageItems.chatId, chatId))
      .orderBy(desc(messageItems.id))
      .limit(400),
  ]);
  const out: LiveEvent[] = [];
  for (const m of said.filter((m) => m.role === "user" && m.text.trim()).slice(0, MAX_ASKED))
    out.push({
      id: `asked:${m.id}`,
      at: m.at.toISOString(),
      kind: "asked",
      state: "done",
      actor: YOU,
      label: "You asked",
      detail: short(m.text, 140),
      proofs: [],
    });
  let tools = 0;
  for (const it of items.reverse()) {
    if (it.itemType !== "function_call" && it.itemType !== "web_search_call") continue;
    const raw = it.item as { name?: string; arguments?: string; action?: { query?: string } };
    const name = it.itemType === "web_search_call" ? "web_search" : (raw.name ?? "");
    const say = TOOLS[name];
    if (!say || tools >= MAX_TOOLS) continue;
    let args: Record<string, unknown> = {};
    try {
      args =
        it.itemType === "web_search_call"
          ? { query: raw.action?.query }
          : (JSON.parse(raw.arguments ?? "{}") as Record<string, unknown>);
    } catch {
      // arguments we can't read: the label alone is still true
    }
    const [label, detail] = say(args);
    tools++;
    out.push({
      id: `tool:${it.id}`,
      at: it.createdAt.toISOString(),
      kind: "tool",
      state: "done",
      actor: ASSISTANT,
      label,
      detail,
      proofs: [],
    });
  }
  return out;
};
