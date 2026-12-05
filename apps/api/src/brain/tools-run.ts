import type { Card } from "@app/shared";
import { z } from "zod";
import { runTool } from "../concierge/tools";
import type { BrainDeps, Turn } from "./deps";
import { searchMemories, searchSummaries } from "./memory/search";
import { orderView } from "./standing/store";
import { standingTool } from "./standing/tool";
import { recordEmbedding } from "./usage";

export interface Outcome {
  result: string;
  card?: Card;
  isError?: boolean;
}

const NO_SPEND_AFTER_READING =
  "Not done: this reply read the web, a file or a connected tool, and paying an agent waits for the user's own go-ahead. Ask them to confirm in their next message.";
const CHOOSE_FIRST =
  "Not hired: these bids were only just shown, and the person has not chosen one. Show the bids, say which ranks first and why in one sentence, and end your reply. Hire only after their next message picks a bid.";
const MARKET = new Set([
  "find_agents",
  "agent_input",
  "get_quotes",
  "hire",
  "ask_agent",
  "agent_profile",
]);

const Save = z.object({
  content: z.string().min(1).max(400),
  kind: z.enum(["fact", "preference", "instruction", "event"]),
  subject: z.enum(["self", "other"]),
  subject_name: z.string().max(80).optional(),
  tags: z.array(z.string()).max(8).default([]),
  importance: z.number().int().min(1).max(10).default(5),
});
const Id = z.object({ memory_id: z.string().uuid() });
const Query = z.object({ query: z.string().min(1).max(300) });
const Reminder = z.object({
  title: z.string().min(1).max(140),
  due_at: z.string(),
  rrule: z.string().optional(),
});
const Watch = z.object({
  url: z.string().max(500),
  what_to_watch: z.string().min(1).max(300),
  every: z.string(),
});
const Update = z.object({
  id: z.string().uuid(),
  action: z.enum(["done", "snooze", "cancel", "accept"]),
  until: z.string().optional(),
});
const Task = z.object({ goal: z.string().min(1).max(4000), title: z.string().min(1).max(100) });
const TaskId = z.object({ id: z.string() });

/** Strict tools send `null` for what they left out. */
const dropNulls = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null))
    : v;

const bad = (what: string): Outcome => ({ result: `invalid input: ${what}`, isError: true });
const hasOffset = (s: string) => /(Z|[+-]\d{2}:?\d{2})$/i.test(s.trim());

/** Runs one function call from the model: validates, acts, and says what happened. */
export async function callTool(
  d: BrainDeps,
  t: Turn,
  name: string,
  rawArgs: string,
): Promise<Outcome> {
  let args: unknown;
  try {
    args = dropNulls(JSON.parse(rawArgs || "{}"));
  } catch {
    return bad("the arguments were not valid JSON");
  }
  const userId = t.user.id;

  if (MARKET.has(name)) {
    if ((name === "hire" || name === "ask_agent") && t.readWeb)
      return { result: NO_SPEND_AFTER_READING, isError: true };
    // Bids asked for in this reply can't be hired in it: the person chooses first, in their words.
    if (name === "hire" && t.quoted) return { result: CHOOSE_FIRST, isError: true };
    if (name === "get_quotes") t.quoted = true;
    const out = await runTool(d.market, { user: t.user, chatId: t.chatId }, name, args);
    t.untrusted = true; // what an agent says is third-party text
    return out;
  }

  switch (name) {
    case "memory_save": {
      const p = Save.safeParse(args);
      if (!p.success) return bad("give content, kind, subject, tags and importance");
      if (!t.memoryOn)
        return {
          result:
            "Memory is turned off or paused in the person's settings, so nothing was saved. Tell them.",
          isError: true,
        };
      const pending = t.untrusted; // not their own words this turn: they must confirm
      const done = await d.memories.add(
        userId,
        {
          content: p.data.content,
          kind: p.data.kind,
          subject: p.data.subject,
          subjectName: p.data.subject_name,
          tags: p.data.tags,
          importance: p.data.importance,
        },
        {
          actor: "chat_tool",
          source: "explicit",
          status: pending ? "pending_confirm" : "active",
          chatId: t.chatId,
          messageIds: t.messageId ? [t.messageId] : [],
        },
      );
      if ("refused" in done)
        return {
          result:
            done.refused === "secret"
              ? "Not saved: it looks like a secret or an ID number, which is never remembered. Say so."
              : "Not saved.",
          isError: true,
        };
      t.emit({
        type: "memory",
        op: done.op === "add" ? "add" : "update",
        id: done.memory.id,
        content: done.memory.content,
      });
      return {
        result: pending
          ? "Saved as a note waiting for the person's OK (this reply used outside content); tell them to confirm it in Memory."
          : "Saved.",
      };
    }
    case "memory_forget": {
      const p = Id.safeParse(args);
      if (!p.success) return bad("memory_id must be an id from the memory note");
      const done = await d.memories.remove(userId, p.data.memory_id, "chat_tool");
      if (!done) return { result: "No such memory.", isError: true };
      t.emit({ type: "memory", op: "delete", id: done.memory.id, content: done.memory.content });
      return { result: "Forgotten." };
    }
    case "memory_search": {
      const p = Query.safeParse(args);
      if (!p.success) return bad("give a query");
      const [e] = await d.luna.embed([p.data.query]).catch(() => []);
      void recordEmbedding(d.db, { userId, chatId: t.chatId }, p.data.query.length);
      const hits = await searchMemories(d.db, userId, p.data.query, e ?? null);
      await d.memories.touch(hits.map((h) => h.memory.id));
      return {
        result: hits.length
          ? JSON.stringify(hits.map((h) => ({ id: h.memory.id, memory: h.memory.content })))
          : "Nothing remembered about that.",
      };
    }
    case "chat_search": {
      const p = Query.safeParse(args);
      if (!p.success) return bad("give a query");
      const [e] = await d.luna.embed([p.data.query]).catch(() => []);
      const found = await searchSummaries(d.db, userId, p.data.query, e ?? null);
      return {
        result: found.length
          ? JSON.stringify(
              found.map((s) => ({
                when: s.createdAt.toISOString().slice(0, 10),
                summary: s.summary,
              })),
            )
          : "No earlier chat matches.",
      };
    }
    case "create_reminder": {
      const p = Reminder.safeParse(args);
      if (!p.success) return bad("give title and due_at");
      if (!hasOffset(p.data.due_at))
        return bad("due_at needs a UTC offset, like 2026-12-06T09:00:00+05:30");
      const made = await d.loops.createReminder(userId, t.chatId, {
        title: p.data.title,
        dueAt: new Date(p.data.due_at),
        rrule: p.data.rrule,
      });
      return "error" in made
        ? { result: made.error, isError: true }
        : { result: `Reminder set (id ${made.id}) for ${made.dueAt?.toISOString()}.` };
    }
    case "create_watch": {
      const p = Watch.safeParse(args);
      if (!p.success) return bad("give url, what_to_watch and every");
      const made = await d.loops.createWatch(userId, t.chatId, {
        url: p.data.url,
        what: p.data.what_to_watch,
        every: p.data.every,
      });
      return "error" in made
        ? { result: made.error, isError: true }
        : {
            result: `Watching it (id ${made.id}); I'll message you if something that matters changes.`,
          };
    }
    case "list_open_loops": {
      const loops = await d.loops.list(userId);
      const orders = ((await d.standing?.store.list(userId)) ?? []).map(orderView);
      const all = [
        ...loops.map((l) => ({
          id: l.id,
          kind: l.kind,
          title: l.title,
          status: l.status,
          due: l.dueAt?.toISOString() ?? null,
          consent: l.consent,
        })),
        ...orders.map(
          ({ id, title, status, schedule, condition, runs, spentUnits, lastValue }) => ({
            id,
            kind: "standing_order",
            title,
            status,
            schedule,
            condition,
            runs,
            spentUsdc: Number(spentUnits) / 1e6,
            lastValue,
          }),
        ),
      ];
      return { result: all.length ? JSON.stringify(all) : "Nothing open." };
    }
    case "create_standing_order":
    case "stop_standing_order":
      return standingTool(d, t, name, args);
    case "update_open_loop": {
      const p = Update.safeParse(args);
      if (!p.success) return bad("give id and action");
      const done = await d.loops.update(
        userId,
        p.data.id,
        p.data.action,
        p.data.until ? new Date(p.data.until) : null,
      );
      return "error" in done
        ? { result: done.error, isError: true }
        : { result: `Done: ${done.title} is now ${done.status}.` };
    }
    case "start_task": {
      const p = Task.safeParse(args);
      if (!p.success) return bad("give goal and title");
      const run = await d.runs.start(userId, t.chatId, p.data);
      if (!("id" in run)) return { result: run.error, isError: true };
      t.runIds.push(run.id);
      t.emit({ type: "run", id: run.id, title: run.title, status: "queued" });
      return {
        result: `Task started (id ${run.id}). It reports back in this chat when done; tell the person in a line.`,
      };
    }
    case "get_task":
    case "cancel_task": {
      const p = TaskId.safeParse(args);
      if (!p.success) return bad("give the task id");
      const run =
        name === "get_task"
          ? await d.runs.get(userId, p.data.id)
          : await d.runs.cancel(userId, p.data.id);
      if (!run) return { result: "No such task.", isError: true };
      if (name === "cancel_task")
        t.emit({ type: "run", id: run.id, title: run.title, status: run.status });
      return {
        result: JSON.stringify({
          id: run.id,
          title: run.title,
          status: run.status,
          result: (run.output as { text?: string } | null)?.text?.slice(0, 1500) ?? null,
        }),
      };
    }
  }
  return { result: `unknown tool ${name}`, isError: true };
}
